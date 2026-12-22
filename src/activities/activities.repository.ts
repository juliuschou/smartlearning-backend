import { Injectable } from '@nestjs/common';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma-app/client';
import { PrismaService } from '../database/prisma.service';
import {
  ActivityIdempotencyConflictError,
  ActivityNotFoundError,
  ActivityQuestionSetNotFoundError,
  ActivityStateConflictError,
  ActivityValidationError,
} from './activity.errors';
import type {
  ActivityQueryDto,
  CreateActivityDto,
  GroupingMode,
  LeaderboardMode,
  UpdateActivitySettingsDto,
} from './activity.dto';

export interface ActivityRow {
  activityId: string;
  title: string;
  activityDate: string | null;
  organizer: string | null;
  status: string;
  groupingMode: GroupingMode;
  leaderboardMode: LeaderboardMode;
  scoringEnabled: boolean;
  anonymousMode: boolean | null;
  nicknameEnabled: boolean | null;
  modeLocked: boolean;
  groupingLocked: boolean;
  questionCount: number;
  teamCount: number;
  teamNames: string[];
  hasJoinInformation: boolean;
  createdAt: string;
}

@Injectable()
export class ActivitiesRepository {
  constructor(private readonly prismaService: PrismaService) {}

  async create(
    hostUserId: string,
    input: CreateActivityDto,
    clientIdempotencyKey: string,
  ) {
    this.validateDate(input.activityDate);
    try {
      new Intl.DateTimeFormat('en-US', {
        timeZone: input.activityTimeZone ?? 'Asia/Taipei',
      });
    } catch {
      throw new ActivityValidationError(
        'activityTimeZone must be a valid IANA time zone.',
      );
    }
    return this.prismaService.client.$transaction(async (tx) => {
      const requestHash = createHash('sha256')
        .update(
          JSON.stringify({
            title: input.title,
            activityDate: input.activityDate ?? null,
            organizer: input.organizer ?? null,
            activityTimeZone: input.activityTimeZone ?? 'Asia/Taipei',
            questionSetId: input.questionSetId ?? null,
          }),
        )
        .digest('hex');
      const idempotencyKey = `M06:CREATE:${hostUserId}:${clientIdempotencyKey}`;
      const reservation = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        INSERT INTO app.activity_event_log
          (actor_user_id, kind, detail, idempotency_key)
        VALUES (
          ${hostUserId}::uuid,
          'SESSION_CREATED'::app.event_kind_e,
          jsonb_build_object('requestHash', ${requestHash}::text),
          ${idempotencyKey}
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id::text AS id
      `);
      if (!reservation.length) {
        const previous = await tx.$queryRaw<
          Array<{
            id: string;
            actorUserId: string | null;
            activityId: string | null;
            kind: string;
            detail: { requestHash?: string } | null;
          }>
        >(Prisma.sql`
          SELECT id::text AS id, actor_user_id::text AS "actorUserId",
            session_id::text AS "activityId", kind::text AS kind, detail
          FROM app.activity_event_log
          WHERE idempotency_key = ${idempotencyKey}
          FOR UPDATE
        `);
        const prior = previous[0];
        if (
          !prior ||
          prior.actorUserId !== hostUserId ||
          prior.kind !== 'SESSION_CREATED' ||
          prior.detail?.requestHash !== requestHash ||
          !prior.activityId
        ) {
          throw new ActivityIdempotencyConflictError();
        }
        return this.get(hostUserId, prior.activityId, tx);
      }
      const activityId = randomUUID();
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO app.teaching_session
          (id, host_user_id, title, activity_date, organizer, activity_tz)
        VALUES (
          ${activityId}::uuid, ${hostUserId}::uuid, ${input.title},
          ${input.activityDate ?? null}::date, ${input.organizer ?? null},
          ${input.activityTimeZone ?? 'Asia/Taipei'}
        )
      `);
      if (input.questionSetId) {
        const sets = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id::text AS id
          FROM app.question_set
          WHERE id = ${input.questionSetId}::uuid
            AND owner_user_id = ${hostUserId}::uuid
            AND is_deleted = FALSE
          FOR SHARE
        `);
        if (!sets.length) throw new ActivityQuestionSetNotFoundError();
        const questions = await tx.$queryRaw<
          Array<{
            id: string;
            stem: string;
            questionType: string;
            sortOrder: number;
            options: Array<{
              optionText: string;
              isCorrect: boolean;
              sortOrder: number;
            }>;
          }>
        >(Prisma.sql`
          SELECT q.id::text AS id, q.stem, q.question_type::text AS "questionType",
            q.sort_order AS "sortOrder",
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'optionText', o.option_text, 'isCorrect', o.is_correct,
              'sortOrder', o.sort_order) ORDER BY o.sort_order)
              FROM app.question_option o WHERE o.question_id = q.id), '[]'::jsonb) AS options
          FROM app.question q
          WHERE q.question_set_id = ${input.questionSetId}::uuid
          ORDER BY q.sort_order
          FOR SHARE OF q
        `);
        for (const question of questions) {
          const [snapshot] = await tx.$queryRaw<
            Array<{ id: string }>
          >(Prisma.sql`
            INSERT INTO app.session_question
              (session_id, source_question_id, source_question_set_id,
               copied_stem, question_type, sort_order)
            VALUES (${activityId}::uuid, ${question.id}::uuid,
              ${input.questionSetId}::uuid, ${question.stem},
              ${question.questionType}::app.question_type_e, ${question.sortOrder})
            RETURNING id::text AS id
          `);
          for (const option of question.options) {
            await tx.$executeRaw(Prisma.sql`
              INSERT INTO app.session_question_option
                (session_question_id, copied_option_text, is_correct, sort_order)
              VALUES (${snapshot.id}::uuid, ${option.optionText},
                ${option.isCorrect}, ${option.sortOrder})
            `);
          }
        }
      }
      await tx.$executeRaw(Prisma.sql`
        UPDATE app.activity_event_log
        SET session_id = ${activityId}::uuid
        WHERE id = ${reservation[0].id}::uuid
      `);
      return this.get(hostUserId, activityId, tx);
    });
  }

  async list(hostUserId: string, query: ActivityQueryDto) {
    const offset = (query.page - 1) * query.limit;
    const status = query.status
      ? Prisma.sql`AND s.status = ${query.status}::app.activity_status_e`
      : Prisma.empty;
    return this.prismaService.client.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<ActivityRow[]>(Prisma.sql`
        SELECT s.id::text AS "activityId", s.title,
          to_char(s.activity_date, 'YYYY-MM-DD') AS "activityDate", s.organizer,
          s.status::text AS status, s.grouping_mode::text AS "groupingMode",
          s.leaderboard_mode::text AS "leaderboardMode", s.scoring_enabled AS "scoringEnabled", s.anonymous_mode AS "anonymousMode",
          s.nickname_enabled AS "nicknameEnabled",
          s.mode_locked AS "modeLocked", s.grouping_locked AS "groupingLocked",
          (SELECT count(*)::int FROM app.session_question q WHERE q.session_id = s.id) AS "questionCount",
          (SELECT count(*)::int FROM app.session_team t WHERE t.session_id = s.id AND t.is_active) AS "teamCount",
          COALESCE((SELECT array_agg(t.name ORDER BY t.team_no) FROM app.session_team t WHERE t.session_id = s.id AND t.is_active), ARRAY[]::text[]) AS "teamNames",
          EXISTS (SELECT 1 FROM app.session_join_info j WHERE j.session_id = s.id AND j.is_active) AS "hasJoinInformation",
          to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt"
        FROM app.teaching_session s
        WHERE s.host_user_id = ${hostUserId}::uuid ${status}
        ORDER BY s.created_at DESC, s.id ASC
        LIMIT ${query.limit} OFFSET ${offset}
      `);
        const count = await tx.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
        SELECT count(*)::bigint AS total FROM app.teaching_session s
        WHERE s.host_user_id = ${hostUserId}::uuid ${status}
      `);
        const totalItems = Number(count[0]?.total ?? 0n);
        const totalPages =
          totalItems === 0 ? 1 : Math.ceil(totalItems / query.limit);
        return {
          items: rows,
          page: query.page,
          limit: query.limit,
          totalItems,
          totalPages,
          hasNextPage: query.page < totalPages,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async get(
    hostUserId: string,
    activityId: string,
    executor: Prisma.TransactionClient | PrismaService['client'] = this
      .prismaService.client,
  ) {
    const rows = await executor.$queryRaw<ActivityRow[]>(Prisma.sql`
      SELECT s.id::text AS "activityId", s.title,
        to_char(s.activity_date, 'YYYY-MM-DD') AS "activityDate", s.organizer,
        s.status::text AS status, s.grouping_mode::text AS "groupingMode",
        s.leaderboard_mode::text AS "leaderboardMode", s.scoring_enabled AS "scoringEnabled", s.anonymous_mode AS "anonymousMode",
        s.nickname_enabled AS "nicknameEnabled",
        s.mode_locked AS "modeLocked", s.grouping_locked AS "groupingLocked",
        (SELECT count(*)::int FROM app.session_question q WHERE q.session_id = s.id) AS "questionCount",
        (SELECT count(*)::int FROM app.session_team t WHERE t.session_id = s.id AND t.is_active) AS "teamCount",
        COALESCE((SELECT array_agg(t.name ORDER BY t.team_no) FROM app.session_team t WHERE t.session_id = s.id AND t.is_active), ARRAY[]::text[]) AS "teamNames",
        EXISTS (SELECT 1 FROM app.session_join_info j WHERE j.session_id = s.id AND j.is_active) AS "hasJoinInformation",
        to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt"
      FROM app.teaching_session s
      WHERE s.id = ${activityId}::uuid AND s.host_user_id = ${hostUserId}::uuid
    `);
    if (!rows[0]) throw new ActivityNotFoundError();
    return rows[0];
  }

  async updateSettings(
    hostUserId: string,
    activityId: string,
    input: UpdateActivitySettingsDto,
  ) {
    this.validateDate(input.activityDate);
    return this.prismaService.client.$transaction(
      async (tx) => {
        const activity = await this.lockActivity(tx, hostUserId, activityId);
        if (activity.status === 'ENDED') throw new ActivityStateConflictError();
        const changesModeOrGrouping =
          input.groupingMode !== undefined ||
          input.leaderboardMode !== undefined ||
          input.teamCount !== undefined ||
          input.teamNames !== undefined;
        if (activity.mode_locked && changesModeOrGrouping)
          throw new ActivityStateConflictError();
        if (activity.first_scoring_opened && input.scoringEnabled !== undefined)
          throw new ActivityStateConflictError();
        const groupingMode = input.groupingMode ?? activity.grouping_mode;
        const leaderboardMode =
          input.leaderboardMode ?? activity.leaderboard_mode;
        this.validateModes(groupingMode, leaderboardMode);
        if (
          (input.teamCount !== undefined || input.teamNames !== undefined) &&
          groupingMode !== 'TEAM'
        ) {
          throw new ActivityValidationError(
            'Grouping parameters are only valid when groupingMode is TEAM.',
          );
        }
        // teamNames 是隊伍組成的唯一來源；teamCount 只是可選的呼叫端期望值，
        // 不要求成對提供，避免部分更新（例如只改 leaderboardMode）被誤擋。
        if (input.teamCount !== undefined && input.teamNames === undefined) {
          throw new ActivityValidationError(
            'teamCount is derived from teamNames; provide teamNames instead.',
          );
        }
        if (
          input.teamNames &&
          input.teamCount !== undefined &&
          input.teamNames.length !== input.teamCount
        ) {
          throw new ActivityValidationError(
            'teamNames length must match teamCount.',
          );
        }
        if (
          groupingMode === 'TEAM' &&
          activity.grouping_mode !== 'TEAM' &&
          input.teamNames === undefined
        ) {
          throw new ActivityValidationError(
            'Provide 2 to 10 team names when switching to TEAM grouping.',
          );
        }
        if (
          input.teamNames &&
          (input.teamNames.length < 2 ||
            input.teamNames.length > 10 ||
            input.teamNames.some(
              (name) => !name.trim() || name.trim().length > 30,
            ) ||
            new Set(
              input.teamNames.map((name) => name.trim().toLocaleLowerCase()),
            ).size !== input.teamNames.length)
        ) {
          throw new ActivityValidationError(
            'TEAM grouping requires 2 to 10 unique non-empty team names of at most 30 characters.',
          );
        }
        if (groupingMode === 'INDIVIDUAL') {
          await tx.$executeRaw(
            Prisma.sql`DELETE FROM app.session_team WHERE session_id = ${activityId}::uuid AND locked_at IS NULL AND is_active`,
          );
        }
        await tx.$executeRaw(Prisma.sql`
        UPDATE app.teaching_session SET
          title = COALESCE(${input.title ?? null}, title),
          activity_date = CASE WHEN ${input.activityDate === undefined} THEN activity_date ELSE ${input.activityDate ?? null}::date END,
          organizer = CASE WHEN ${input.organizer === undefined} THEN organizer ELSE ${input.organizer ?? null} END,
          grouping_mode = ${groupingMode}::app.grouping_mode_e,
          leaderboard_mode = ${leaderboardMode}::app.leaderboard_mode_e,
          scoring_enabled = COALESCE(${input.scoringEnabled ?? null}, scoring_enabled),
          anonymous_mode = CASE WHEN ${input.anonymousMode === undefined} THEN anonymous_mode ELSE ${input.anonymousMode ?? null} END,
          nickname_enabled = CASE WHEN ${input.nicknameEnabled === undefined} THEN nickname_enabled ELSE ${input.nicknameEnabled ?? null} END,
          updated_at = statement_timestamp()
        WHERE id = ${activityId}::uuid AND host_user_id = ${hostUserId}::uuid
      `);
        if (input.teamNames) {
          const currentTeams = await tx.$queryRaw<
            Array<{ names: string[] | null }>
          >(
            Prisma.sql`SELECT array_agg(name ORDER BY team_no) AS names FROM app.session_team WHERE session_id = ${activityId}::uuid AND is_active AND locked_at IS NULL`,
          );
          const currentNames = currentTeams[0]?.names ?? [];
          const requestedNames = input.teamNames.map((name) => name.trim());
          const unchanged =
            currentNames.length === requestedNames.length &&
            currentNames.every((name, index) => name === requestedNames[index]);
          if (!unchanged) {
            await tx.$executeRaw(
              Prisma.sql`DELETE FROM app.session_team WHERE session_id = ${activityId}::uuid AND locked_at IS NULL AND is_active`,
            );
            for (let i = 0; i < requestedNames.length; i++) {
              await tx.$executeRaw(
                Prisma.sql`INSERT INTO app.session_team(session_id, team_no, name) VALUES (${activityId}::uuid, ${i + 1}, ${requestedNames[i]})`,
              );
            }
          }
        }
        if (
          groupingMode !== activity.grouping_mode ||
          leaderboardMode !== activity.leaderboard_mode
        ) {
          await this.logEvent(tx, activityId, hostUserId, 'MODE_CHANGED', {
            groupingMode,
            leaderboardMode,
          });
        }
        return this.get(hostUserId, activityId, tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async confirmGrouping(hostUserId: string, activityId: string) {
    return this.prismaService.client.$transaction(
      async (tx) => {
        const activity = await this.lockActivity(tx, hostUserId, activityId);
        if (
          activity.status === 'ENDED' ||
          activity.grouping_mode !== 'TEAM' ||
          activity.grouping_locked ||
          activity.first_scoring_opened
        )
          throw new ActivityStateConflictError();
        const teams = await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT id::text AS id FROM app.session_team WHERE session_id = ${activityId}::uuid AND is_active ORDER BY team_no FOR UPDATE`,
        );
        if (teams.length < 2)
          throw new ActivityValidationError(
            'At least two teams are required before confirming grouping.',
          );
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.session_team SET locked_at = statement_timestamp(), updated_at = statement_timestamp() WHERE session_id = ${activityId}::uuid AND is_active`,
        );
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.teaching_session SET grouping_locked = TRUE, mode_locked = TRUE, updated_at = statement_timestamp() WHERE id = ${activityId}::uuid`,
        );
        await this.logEvent(
          tx,
          activityId,
          hostUserId,
          'GROUPING_CONFIRMED',
          {},
        );
        return this.get(hostUserId, activityId, tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async unlockAndRebuild(
    hostUserId: string,
    activityId: string,
    input: {
      groupingMode: GroupingMode;
      leaderboardMode: LeaderboardMode;
      teamNames: string[];
    },
  ) {
    return this.prismaService.client.$transaction(
      async (tx) => {
        const activity = await this.lockActivity(tx, hostUserId, activityId);
        if (
          activity.status === 'ENDED' ||
          !activity.grouping_locked ||
          activity.first_scoring_opened
        )
          throw new ActivityStateConflictError();
        this.validateModes(input.groupingMode, input.leaderboardMode);
        const settled = await tx.$queryRaw<Array<{ exists: boolean }>>(
          Prisma.sql`SELECT EXISTS(SELECT 1 FROM app.team_score_ledger WHERE session_id = ${activityId}::uuid AND status = 'COMPLETED'::app.settlement_status_e) AS exists`,
        );
        if (settled[0]?.exists) throw new ActivityStateConflictError();
        const activeTeams = await tx.$queryRaw<
          Array<{ names: string[] | null }>
        >(
          Prisma.sql`SELECT array_agg(name ORDER BY team_no) AS names FROM app.session_team WHERE session_id = ${activityId}::uuid AND is_active`,
        );
        const currentTeamNames = activeTeams[0]?.names ?? [];
        const requestedTeamNames = input.teamNames.map((name) => name.trim());
        if (
          activity.grouping_mode === input.groupingMode &&
          activity.leaderboard_mode === input.leaderboardMode &&
          currentTeamNames.length === requestedTeamNames.length &&
          currentTeamNames.every(
            (name, index) => name === requestedTeamNames[index],
          )
        ) {
          return this.get(hostUserId, activityId, tx);
        }
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.team_membership SET is_active = FALSE WHERE is_active AND team_id IN (SELECT id FROM app.session_team WHERE session_id = ${activityId}::uuid AND is_active)`,
        );
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.session_team SET is_active = FALSE, updated_at = statement_timestamp() WHERE session_id = ${activityId}::uuid AND is_active`,
        );
        if (input.groupingMode === 'TEAM') {
          if (
            input.teamNames.length < 2 ||
            input.teamNames.length > 10 ||
            input.teamNames.some(
              (name) => !name.trim() || name.trim().length > 30,
            ) ||
            new Set(
              input.teamNames.map((name) => name.trim().toLocaleLowerCase()),
            ).size !== input.teamNames.length
          )
            throw new ActivityValidationError(
              'TEAM grouping requires 2 to 10 unique team names of at most 30 characters.',
            );
          for (let i = 0; i < input.teamNames.length; i++) {
            await tx.$executeRaw(
              Prisma.sql`INSERT INTO app.session_team(session_id, team_no, name) VALUES (${activityId}::uuid, ${i + 1}, ${input.teamNames[i].trim()})`,
            );
          }
        }
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.teaching_session SET grouping_mode = ${input.groupingMode}::app.grouping_mode_e, leaderboard_mode = ${input.leaderboardMode}::app.leaderboard_mode_e, grouping_locked = ${input.groupingMode === 'TEAM'}, mode_locked = ${input.groupingMode === 'TEAM'}, updated_at = statement_timestamp() WHERE id = ${activityId}::uuid`,
        );
        await this.logEvent(tx, activityId, hostUserId, 'GROUPING_REBUILT', {
          groupingMode: input.groupingMode,
          leaderboardMode: input.leaderboardMode,
          teamCount: input.teamNames.length,
        });
        return this.get(hostUserId, activityId, tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async manageJoinInformation(
    hostUserId: string,
    activityId: string,
    revoke: boolean,
    baseUrl: string,
    clientIdempotencyKey?: string,
  ) {
    return this.prismaService.client.$transaction(
      async (tx) => {
        const activity = await this.lockActivity(tx, hostUserId, activityId);
        if (revoke) {
          await tx.$executeRaw(
            Prisma.sql`UPDATE app.session_join_info SET is_active = FALSE, revoked_at = COALESCE(revoked_at, statement_timestamp()) WHERE session_id = ${activityId}::uuid AND is_active`,
          );
          await this.logEvent(
            tx,
            activityId,
            hostUserId,
            'JOIN_INFO_REVOKED',
            {},
          );
          return null;
        }
        if (!clientIdempotencyKey)
          throw new ActivityValidationError('Idempotency-Key is required.');
        const idempotencyKey = `M06:JOIN_INFO:${hostUserId}:${activityId}:${clientIdempotencyKey}`;
        const reservation = await tx.$queryRaw<
          Array<{ id: string }>
        >(Prisma.sql`
          INSERT INTO app.activity_event_log
            (session_id, actor_user_id, kind, detail, idempotency_key)
          VALUES (${activityId}::uuid, ${hostUserId}::uuid,
            'JOIN_INFO_ISSUED'::app.event_kind_e, '{}'::jsonb, ${idempotencyKey})
          ON CONFLICT (idempotency_key) DO NOTHING
          RETURNING id::text AS id
        `);
        if (!reservation.length) {
          const previousIssue = await tx.$queryRaw<
            Array<{
              sessionId: string;
              actorUserId: string;
              kind: string;
              detail: { generation?: number };
            }>
          >(Prisma.sql`
            SELECT session_id::text AS "sessionId",
              actor_user_id::text AS "actorUserId", kind::text AS kind, detail
            FROM app.activity_event_log
            WHERE idempotency_key = ${idempotencyKey}
            FOR UPDATE
          `);
          const prior = previousIssue[0];
          if (
            !prior ||
            prior.sessionId !== activityId ||
            prior.actorUserId !== hostUserId ||
            prior.kind !== 'JOIN_INFO_ISSUED' ||
            !prior.detail?.generation
          ) {
            throw new ActivityIdempotencyConflictError();
          }
          const priorInfo = await tx.$queryRaw<
            Array<{ gamePin: string; joinUrlToken: string; generation: number }>
          >(Prisma.sql`
            SELECT game_pin AS "gamePin", join_url_token AS "joinUrlToken",
              generation
            FROM app.session_join_info
            WHERE session_id = ${activityId}::uuid
              AND generation = ${prior.detail.generation}
          `);
          if (!priorInfo[0]) throw new ActivityIdempotencyConflictError();
          const priorJoinUrl = `${baseUrl.replace(/\/$/, '')}/join/${priorInfo[0].joinUrlToken}`;
          return {
            gamePin: priorInfo[0].gamePin,
            qrCodePayload: priorJoinUrl,
            joinUrl: priorJoinUrl,
            generation: priorInfo[0].generation,
          };
        }
        if (activity.status === 'ENDED') throw new ActivityStateConflictError();
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.session_join_info SET is_active = FALSE, revoked_at = COALESCE(revoked_at, statement_timestamp()) WHERE session_id = ${activityId}::uuid AND is_active`,
        );
        const previous = await tx.$queryRaw<Array<{ generation: number }>>(
          Prisma.sql`SELECT COALESCE(MAX(generation), 0)::int AS generation FROM app.session_join_info WHERE session_id = ${activityId}::uuid`,
        );
        const generation = (previous[0]?.generation ?? 0) + 1;
        for (let attempt = 0; attempt < 10; attempt++) {
          const pin = randomInt(0, 1_000_000).toString().padStart(6, '0');
          const token =
            randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
          const inserted = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          INSERT INTO app.session_join_info(session_id, generation, game_pin, join_url_token)
          VALUES (${activityId}::uuid, ${generation}, ${pin}, ${token})
          ON CONFLICT DO NOTHING
          RETURNING id::text AS id
        `);
          if (inserted.length) {
            await tx.$executeRaw(Prisma.sql`
              UPDATE app.activity_event_log
              SET detail = jsonb_build_object('generation', ${generation}::integer)
              WHERE id = ${reservation[0].id}::uuid
            `);
            const joinUrl = `${baseUrl.replace(/\/$/, '')}/join/${token}`;
            return {
              gamePin: pin,
              qrCodePayload: joinUrl,
              joinUrl,
              generation,
            };
          }
        }
        throw new ActivityValidationError(
          'Could not allocate an available Game PIN.',
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async start(hostUserId: string, activityId: string) {
    return this.prismaService.client.$transaction(
      async (tx) => {
        const activity = await this.lockActivity(tx, hostUserId, activityId);
        if (activity.status !== 'NOT_STARTED')
          throw new ActivityStateConflictError();
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.teaching_session SET status = 'IN_PROGRESS'::app.activity_status_e, started_at = COALESCE(started_at, statement_timestamp()), updated_at = statement_timestamp() WHERE id = ${activityId}::uuid`,
        );
        await this.logEvent(tx, activityId, hostUserId, 'SESSION_STARTED', {});
        return this.get(hostUserId, activityId, tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async end(hostUserId: string, activityId: string) {
    return this.prismaService.client.$transaction(
      async (tx) => {
        const activity = await this.lockActivity(tx, hostUserId, activityId);
        if (activity.status === 'ENDED')
          return this.get(hostUserId, activityId, tx);
        if (activity.status !== 'IN_PROGRESS')
          throw new ActivityStateConflictError();
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.session_question SET control_status = 'ANSWER_STOPPED'::app.question_control_status_e, closed_at = COALESCE(closed_at, statement_timestamp()) WHERE session_id = ${activityId}::uuid AND control_status = 'OPEN'::app.question_control_status_e`,
        );
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.session_join_info SET is_active = FALSE, revoked_at = COALESCE(revoked_at, statement_timestamp()) WHERE session_id = ${activityId}::uuid AND is_active`,
        );
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.participant_credential SET revoked_at = COALESCE(revoked_at, statement_timestamp()) WHERE participant_id IN (SELECT id FROM app.participant WHERE session_id = ${activityId}::uuid) AND revoked_at IS NULL`,
        );
        const leases = await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT id::text AS id FROM app.control_lease WHERE session_id = ${activityId}::uuid AND released_at IS NULL ORDER BY id FOR UPDATE`,
        );
        for (const lease of leases) {
          await tx.$executeRaw(
            Prisma.sql`UPDATE app.control_lease SET released_at = COALESCE(released_at, statement_timestamp()) WHERE id = ${lease.id}::uuid AND released_at IS NULL`,
          );
          await this.logEvent(tx, activityId, hostUserId, 'LEASE_RELEASED', {
            reason: 'ACTIVITY_ENDED',
          });
        }
        await tx.$executeRaw(
          Prisma.sql`UPDATE app.teaching_session SET status = 'ENDED'::app.activity_status_e, ended_at = COALESCE(ended_at, statement_timestamp()), current_lease_id = NULL, current_question_id = NULL, projection_state = 'SAFE_STANDBY'::app.projection_state_e, updated_at = statement_timestamp() WHERE id = ${activityId}::uuid`,
        );
        await this.logEvent(tx, activityId, hostUserId, 'SESSION_ENDED', {});
        return this.get(hostUserId, activityId, tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async lockActivity(
    tx: Prisma.TransactionClient,
    hostUserId: string,
    activityId: string,
  ) {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        status: string;
        grouping_mode: GroupingMode;
        leaderboard_mode: LeaderboardMode;
        grouping_locked: boolean;
        mode_locked: boolean;
        first_scoring_opened: boolean;
        scoring_enabled: boolean;
      }>
    >(
      Prisma.sql`SELECT id::text AS id, status::text AS status, grouping_mode::text AS grouping_mode, leaderboard_mode::text AS leaderboard_mode, grouping_locked, mode_locked, first_scoring_opened, scoring_enabled FROM app.teaching_session WHERE id = ${activityId}::uuid AND host_user_id = ${hostUserId}::uuid FOR UPDATE`,
    );
    if (!rows[0]) throw new ActivityNotFoundError();
    return rows[0];
  }

  private async logEvent(
    tx: Prisma.TransactionClient,
    activityId: string,
    actorId: string,
    kind: string,
    detail: object,
  ) {
    await tx.$executeRaw(
      Prisma.sql`INSERT INTO app.activity_event_log(session_id, actor_user_id, kind, detail, idempotency_key) VALUES (${activityId}::uuid, ${actorId}::uuid, ${kind}::app.event_kind_e, ${JSON.stringify(detail)}::jsonb, ${`M06:${kind}:${activityId}:${randomUUID()}`})`,
    );
  }

  private validateModes(grouping: string, leaderboard: string) {
    if (!(
      (grouping === 'INDIVIDUAL' &&
        ['NONE', 'INDIVIDUAL'].includes(leaderboard)) ||
      (grouping === 'TEAM' && ['NONE', 'TEAM'].includes(leaderboard))
    )) {
      throw new ActivityValidationError(
        'The groupingMode and leaderboardMode combination is not supported.',
      );
    }
  }

  private validateDate(value?: string | null) {
    if (value == null) return;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ||
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
    ) {
      throw new ActivityValidationError(
        'activityDate must be a valid YYYY-MM-DD date.',
      );
    }
  }
}

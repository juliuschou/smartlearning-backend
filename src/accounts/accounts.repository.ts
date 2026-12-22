import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-app/client';
import { PrismaService } from '../database/prisma.service';
import { EncryptedMailPayload } from '../auth/reset-mail.service';
import { lockRoleIntegrityInvariants } from '../roles/role-invariants';
import { TeacherManageableRoleCode } from './update-teacher-roles.dto';
import {
  TeacherQueryDto,
  TeacherSortField,
  TeacherStatus,
} from './teacher-query.dto';
import { UpdateTeacherDto } from './update-teacher.dto';
import { TeacherActivityLifecycleRepository } from './teacher-activity-lifecycle.repository';
import {
  TeacherBatchOperation,
  TeacherBatchRequestDto,
} from './teacher-batch.dto';

export interface CreatedTeacherAccount {
  accountId: string;
  email: string;
  name: string;
  accountName: string;
  inviteExpiresAt: Date;
}

export interface TeacherListItem {
  accountId: string;
  status: TeacherStatus;
  name: string;
  accountName: string;
  email: string;
  updatedAt: string;
}

export interface TeacherDetail extends TeacherListItem {
  emailVerified: boolean;
  roleCodes: TeacherManageableRoleCode[];
  phone: string | null;
}

export interface TeacherPage {
  items: TeacherListItem[];
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
}

export interface TeacherActivityItem {
  activityId: string;
  title: string;
  activityDate: string | null;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'ENDED';
  joinedCount: number;
  summary: {
    overallCorrectRate: number | null;
    overallCompletionRate: number | null;
    textFeedbackCount: number;
  };
  questions: Array<{
    questionId: string;
    questionNumber: number;
    questionType: 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE' | 'VOTE' | 'OPEN_TEXT';
    eligibleCount: number;
    answeredCount: number;
    correctRate: number | null;
    answerDistribution: Array<{ option: string; count: number }>;
  }>;
  leaderboardSummary: { published: boolean; entryCount: number | null };
}

export interface TeacherActivityPage {
  items: TeacherActivityItem[];
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
}

const TEACHER_SORT_SQL: Record<TeacherSortField, string> = {
  createdAt: 'account.created_at',
  name: 'account.name',
  accountName: 'account.account_name',
  email: 'account.email',
  status: 'account.status',
};

@Injectable()
export class AccountsRepository {
  private readonly logger = new Logger(AccountsRepository.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly activityLifecycle: TeacherActivityLifecycleRepository,
  ) {}

  async listTeachers(input: TeacherQueryDto): Promise<TeacherPage> {
    const escapedSearch = input.search?.replace(/[\\%_]/g, '\\$&');
    const searchClause = escapedSearch
      ? Prisma.sql`AND (
          account.name ILIKE ${`%${escapedSearch}%`} ESCAPE E'\\\\'
          OR account.account_name ILIKE ${`%${escapedSearch}%`} ESCAPE E'\\\\'
          OR account.email ILIKE ${`%${escapedSearch}%`} ESCAPE E'\\\\'
        )`
      : Prisma.empty;
    const statusClause = input.status
      ? Prisma.sql`AND account.status = ${input.status}::app.user_status_e`
      : Prisma.empty;
    const sortColumn = TEACHER_SORT_SQL[input.sortBy];
    const direction = input.sortDirection.toUpperCase();
    const offset = (input.page - 1) * input.limit;

    return this.prismaService.client.$transaction(
      async (transaction) => {
        const rows = await transaction.$queryRaw<TeacherListItem[]>(Prisma.sql`
          SELECT
            account.id::text AS "accountId",
            account.status::text AS status,
            account.name AS name,
            account.account_name AS "accountName",
            account.email AS email,
            to_char(account.updated_at AT TIME ZONE 'UTC',
              'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt"
          FROM app.user_account AS account
          WHERE EXISTS (
            SELECT 1
            FROM app.user_role AS assignment
            JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
            WHERE assignment.user_account_id = account.id
              AND assigned_role.role_code = 'TEACHER'
          )
          ${statusClause}
          ${searchClause}
          ORDER BY ${Prisma.raw(sortColumn)} ${Prisma.raw(direction)}, account.id ASC
          LIMIT ${input.limit}
          OFFSET ${offset}
        `);
        const counts = await transaction.$queryRaw<Array<{ total: bigint }>>(
          Prisma.sql`
            SELECT COUNT(*)::bigint AS total
            FROM app.user_account AS account
            WHERE EXISTS (
              SELECT 1
              FROM app.user_role AS assignment
              JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
              WHERE assignment.user_account_id = account.id
                AND assigned_role.role_code = 'TEACHER'
            )
            ${statusClause}
            ${searchClause}
          `,
        );
        const totalItems = Number(counts[0]?.total ?? 0n);
        const totalPages = Math.ceil(totalItems / input.limit);
        return {
          items: rows,
          page: input.page,
          limit: input.limit,
          totalItems,
          totalPages,
          hasNextPage: input.page < totalPages,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async findTeacher(accountId: string): Promise<TeacherDetail | null> {
    const accounts = await this.prismaService.client.$queryRaw<TeacherDetail[]>(
      Prisma.sql`
        SELECT
          account.id::text AS "accountId",
          account.status::text AS status,
          account.name AS name,
          account.account_name AS "accountName",
          account.email AS email,
          account.email_verified AS "emailVerified",
          account.phone AS phone,
          to_char(account.updated_at AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt"
        FROM app.user_account AS account
        WHERE account.id = ${accountId}::uuid
          AND EXISTS (
            SELECT 1
            FROM app.user_role AS assignment
            JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
            WHERE assignment.user_account_id = account.id
              AND assigned_role.role_code = 'TEACHER'
          )
      `,
    );
    const account = accounts[0];
    if (!account) return null;
    const assignments = await this.prismaService.client.$queryRaw<
      Array<{ roleCode: TeacherManageableRoleCode }>
    >(Prisma.sql`
      SELECT assigned_role.role_code AS "roleCode"
      FROM app.user_role AS assignment
      JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
      WHERE assignment.user_account_id = ${accountId}::uuid
      ORDER BY assigned_role.role_code
    `);
    return { ...account, roleCodes: assignments.map((item) => item.roleCode) };
  }

  async listTeacherActivities(input: {
    accountId: string;
    page: number;
    limit: number;
  }): Promise<TeacherActivityPage> {
    const offset = (input.page - 1) * input.limit;
    return this.prismaService.client.$transaction(
      async (transaction) => {
        const countRows = await transaction.$queryRaw<Array<{ total: bigint }>>(
          Prisma.sql`
            SELECT COUNT(*)::bigint AS total
            FROM app.teaching_session
            WHERE host_user_id = ${input.accountId}::uuid
          `,
        );
        const totalItems = Number(countRows[0]?.total ?? 0n);
        const totalPages = Math.ceil(totalItems / input.limit);
        const rows = await transaction.$queryRaw<
          TeacherActivityItem[]
        >(Prisma.sql`
          SELECT
            session.id::text AS "activityId",
            session.title AS title,
            to_char(session.activity_date, 'YYYY-MM-DD') AS "activityDate",
            session.status::text AS status,
            (SELECT COUNT(*)::int FROM app.participant participant
              WHERE participant.session_id = session.id) AS "joinedCount",
            jsonb_build_object(
              'overallCorrectRate', summary.overall_correct_rate::double precision,
              'overallCompletionRate', summary.overall_completion_rate::double precision,
              'textFeedbackCount', COALESCE(summary.text_feedback_count, 0)
            ) AS summary,
            COALESCE((
              SELECT jsonb_agg(
                jsonb_build_object(
                  'questionId', question.id::text,
                  'questionNumber', question.sort_order,
                  'questionType', question.question_type::text,
                  'eligibleCount', COALESCE(stats.eligible_count, 0),
                  'answeredCount', COALESCE(stats.answered_count, 0),
                  'correctRate', CASE
                    WHEN question.question_type IN (
                      'SINGLE_CHOICE'::app.question_type_e,
                      'MULTIPLE_CHOICE'::app.question_type_e
                    ) AND COALESCE(stats.eligible_count, 0) > 0
                      AND stats.status = 'COMPLETED'::app.settlement_status_e
                    THEN stats.correct_count::numeric / stats.eligible_count
                    ELSE NULL
                  END,
                  'answerDistribution', COALESCE((
                    SELECT jsonb_agg(
                      jsonb_build_object(
                        'option', option.copied_option_text,
                        'count', COALESCE(distribution.count, 0)
                      ) ORDER BY option.sort_order
                    )
                    FROM app.session_question_option option
                    LEFT JOIN app.answer_distribution distribution
                      ON distribution.session_question_id = question.id
                      AND distribution.session_question_option_id = option.id
                    WHERE option.session_question_id = question.id
                  ), '[]'::jsonb)
                ) ORDER BY question.sort_order
              )
              FROM app.session_question question
              LEFT JOIN app.question_stat stats ON stats.session_question_id = question.id
              WHERE question.session_id = session.id
            ), '[]'::jsonb) AS questions,
            jsonb_build_object(
              'published', EXISTS (
                SELECT 1 FROM app.publish_log publication
                WHERE publication.session_id = session.id
                  AND publication.kind IN (
                    'LEADERBOARD_INDIVIDUAL'::app.publish_kind_e,
                    'LEADERBOARD_TEAM'::app.publish_kind_e
                  )
              ),
              'entryCount', CASE WHEN EXISTS (
                SELECT 1 FROM app.publish_log publication
                WHERE publication.session_id = session.id
                  AND publication.kind IN (
                    'LEADERBOARD_INDIVIDUAL'::app.publish_kind_e,
                    'LEADERBOARD_TEAM'::app.publish_kind_e
                  )
              ) THEN (
                SELECT COUNT(*)::int FROM app.leaderboard_entry entry
                WHERE entry.session_id = session.id
              ) ELSE NULL END
            ) AS "leaderboardSummary"
          FROM app.teaching_session session
          LEFT JOIN app.activity_summary summary ON summary.session_id = session.id
          WHERE session.host_user_id = ${input.accountId}::uuid
          ORDER BY session.created_at DESC, session.id ASC
          LIMIT ${input.limit}
          OFFSET ${offset}
        `);
        return {
          items: rows,
          page: input.page,
          limit: input.limit,
          totalItems,
          totalPages,
          hasNextPage: input.page < totalPages,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async updateTeacher(input: {
    accountId: string;
    patch: UpdateTeacherDto;
    email: string;
    emailVerificationTokenHash?: string;
    emailVerificationExpiresAt?: Date;
    emailVerificationMail?: EncryptedMailPayload;
  }): Promise<TeacherDetail> {
    return this.prismaService.client.$transaction(async (transaction) => {
      const currentRows = await transaction.$queryRaw<
        Array<{ email: string; updatedAt: string; isTeacher: boolean }>
      >(Prisma.sql`
        SELECT account.email AS email,
          to_char(account.updated_at AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt",
          EXISTS (
            SELECT 1
            FROM app.user_role AS assignment
            JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
            WHERE assignment.user_account_id = account.id
              AND assigned_role.role_code = 'TEACHER'
          ) AS "isTeacher"
        FROM app.user_account AS account
        WHERE account.id = ${input.accountId}::uuid
        FOR UPDATE
      `);
      const current = currentRows[0];
      if (!current?.isTeacher) throw new TeacherNotFoundError();
      if (current.updatedAt !== input.patch.expectedUpdatedAt) {
        throw new TeacherVersionConflictError();
      }

      const emailChanged =
        current.email.toLowerCase() !== input.email.toLowerCase();
      if (emailChanged) {
        const duplicates = await transaction.$queryRaw<
          Array<{ found: boolean }>
        >(
          Prisma.sql`
            SELECT EXISTS (
              SELECT 1 FROM app.user_account
              WHERE lower(email) = ${input.email} AND id <> ${input.accountId}::uuid
            ) AS found
          `,
        );
        if (duplicates[0]?.found) throw new TeacherEmailConflictError();
        const recentMail = await transaction.$queryRaw<
          Array<{ found: boolean }>
        >(
          Prisma.sql`
            SELECT EXISTS (
              SELECT 1 FROM app.one_time_link
              WHERE user_account_id = ${input.accountId}::uuid
                AND last_sent_at > statement_timestamp() - INTERVAL '60 seconds'
            ) AS found
          `,
        );
        if (recentMail[0]?.found) throw new TeacherEmailCooldownError();
        if (
          !input.emailVerificationTokenHash ||
          !input.emailVerificationExpiresAt ||
          !input.emailVerificationMail
        ) {
          throw new Error('Email verification material is required.');
        }
      }

      if (input.patch.accountName !== undefined) {
        const duplicateNames = await transaction.$queryRaw<
          Array<{ found: boolean }>
        >(Prisma.sql`
          SELECT EXISTS (
            SELECT 1 FROM app.user_account
            WHERE lower(account_name) = lower(${input.patch.accountName})
              AND id <> ${input.accountId}::uuid
          ) AS found
        `);
        if (duplicateNames[0]?.found) {
          throw new TeacherAccountNameConflictError();
        }
      }

      const assignments: Prisma.Sql[] = [];
      if (input.patch.name !== undefined) {
        assignments.push(Prisma.sql`name = ${input.patch.name}`);
      }
      if (input.patch.accountName !== undefined) {
        assignments.push(Prisma.sql`account_name = ${input.patch.accountName}`);
      }
      if (input.patch.phone !== undefined) {
        assignments.push(Prisma.sql`phone = ${input.patch.phone}`);
      }
      if (emailChanged) {
        assignments.push(
          Prisma.sql`email = ${input.email}`,
          Prisma.sql`email_verified = FALSE`,
        );
      }
      assignments.push(Prisma.sql`updated_at = statement_timestamp()`);

      const updateRows = await transaction.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          UPDATE app.user_account
          SET ${Prisma.join(assignments, ', ')}
          WHERE id = ${input.accountId}::uuid
            AND updated_at = ${input.patch.expectedUpdatedAt}::timestamptz
          RETURNING id::text AS id
        `,
      );
      if (updateRows.length !== 1) throw new TeacherVersionConflictError();

      if (emailChanged) {
        const verificationTokenHash = input.emailVerificationTokenHash;
        const verificationExpiresAt = input.emailVerificationExpiresAt;
        const verificationMail = input.emailVerificationMail;
        if (
          !verificationTokenHash ||
          !verificationExpiresAt ||
          !verificationMail
        ) {
          throw new Error('Email verification material is required.');
        }
        await transaction.$executeRaw(Prisma.sql`
          UPDATE app.email_outbox
          SET status = 'CANCELLED',
              encrypted_payload = '', encryption_nonce = '', encryption_tag = '',
              locked_until = NULL, claim_token = NULL,
              updated_at = statement_timestamp()
          WHERE status = 'PENDING'
            AND related_id IN (
              SELECT id FROM app.one_time_link
              WHERE user_account_id = ${input.accountId}::uuid
                AND kind = 'EMAIL_VERIFICATION'::app.one_time_link_kind_e
                AND status = 'PENDING'::app.link_status_e
            )
        `);
        await transaction.$executeRaw(Prisma.sql`
          UPDATE app.one_time_link
          SET status = 'SUPERSEDED'::app.link_status_e,
              superseded_at = statement_timestamp()
          WHERE user_account_id = ${input.accountId}::uuid
            AND kind = 'EMAIL_VERIFICATION'::app.one_time_link_kind_e
            AND status = 'PENDING'::app.link_status_e
            AND used_at IS NULL AND superseded_at IS NULL
        `);
        const links = await transaction.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            INSERT INTO app.one_time_link (
              user_account_id, kind, token_hash, status, expires_at, last_sent_at
            ) VALUES (
              ${input.accountId}::uuid,
              'EMAIL_VERIFICATION'::app.one_time_link_kind_e,
              ${verificationTokenHash},
              'PENDING'::app.link_status_e,
              ${verificationExpiresAt},
              statement_timestamp()
            ) RETURNING id::text AS id
          `,
        );
        const link = links[0];
        if (!link) throw new Error('Email verification link was not created.');
        await transaction.$executeRaw(Prisma.sql`
          INSERT INTO app.email_outbox (
            purpose, related_id, encrypted_payload, encryption_nonce, encryption_tag
          ) VALUES (
            'EMAIL_VERIFICATION', ${link.id}::uuid,
            ${verificationMail.encryptedPayload},
            ${verificationMail.encryptionNonce},
            ${verificationMail.encryptionTag}
          )
        `);
      }

      return this.findTeacherInTransaction(transaction, input.accountId);
    });
  }

  private async findTeacherInTransaction(
    transaction: Prisma.TransactionClient,
    accountId: string,
  ): Promise<TeacherDetail> {
    const rows = await transaction.$queryRaw<TeacherDetail[]>(Prisma.sql`
      SELECT account.id::text AS "accountId",
        account.status::text AS status,
        account.name AS name,
        account.account_name AS "accountName",
        account.email AS email,
        account.email_verified AS "emailVerified",
        account.phone AS phone,
        to_char(account.updated_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt"
      FROM app.user_account AS account
      WHERE account.id = ${accountId}::uuid
    `);
    const account = rows[0];
    if (!account) throw new TeacherNotFoundError();
    const assignments = await transaction.$queryRaw<
      Array<{ roleCode: TeacherManageableRoleCode }>
    >(Prisma.sql`
      SELECT assigned_role.role_code AS "roleCode"
      FROM app.user_role AS assignment
      JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
      WHERE assignment.user_account_id = ${accountId}::uuid
      ORDER BY assigned_role.role_code
    `);
    return { ...account, roleCodes: assignments.map((item) => item.roleCode) };
  }

  async activateInvitedTeacher(
    accountId: string,
  ): Promise<{ accountId: string; status: 'ACTIVE' }> {
    return this.prismaService.client.$transaction(
      async (transaction) => {
        await lockRoleIntegrityInvariants(transaction);
        const accounts = await transaction.$queryRaw<
          Array<{
            status: string;
            isTeacher: boolean;
            hasEffectiveRole: boolean;
          }>
        >(Prisma.sql`
          SELECT account.status::text AS status,
            EXISTS (
              SELECT 1 FROM app.user_role AS assignment
              JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
              WHERE assignment.user_account_id = account.id
                AND assigned_role.role_code = 'TEACHER'
            ) AS "isTeacher",
            EXISTS (
              SELECT 1 FROM app.user_role AS assignment
              JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
              WHERE assignment.user_account_id = account.id
                AND assigned_role.status = 'ENABLED'::app.role_status_e
                AND assigned_role.role_code IN ('SYSTEM_ADMIN', 'TEACHER')
            ) AS "hasEffectiveRole"
          FROM app.user_account AS account
          WHERE account.id = ${accountId}::uuid
          FOR UPDATE
        `);
        const account = accounts[0];
        if (!account?.isTeacher) throw new TeacherNotFoundError();
        if (account.status !== 'INVITED') {
          throw new TeacherActivationError(
            'TEACHER_ACTIVATION_NOT_ALLOWED',
            'Only invited teachers can be activated directly.',
          );
        }
        if (!account.hasEffectiveRole) {
          throw new TeacherActivationError(
            'TEACHER_EFFECTIVE_ROLE_REQUIRED',
            'A teacher must have at least one enabled role before activation.',
          );
        }
        const updated = await transaction.$executeRaw(Prisma.sql`
          UPDATE app.user_account
          SET status = 'ACTIVE'::app.user_status_e,
              email_verified = TRUE,
              updated_at = statement_timestamp()
          WHERE id = ${accountId}::uuid
            AND status = 'INVITED'::app.user_status_e
        `);
        if (updated !== 1) {
          throw new TeacherActivationError(
            'TEACHER_STATUS_TRANSITION_CONFLICT',
            'The teacher status changed. Refresh and retry.',
          );
        }
        return { accountId, status: 'ACTIVE' };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async reactivateTeacher(
    accountId: string,
  ): Promise<{ accountId: string; status: 'ACTIVE' }> {
    return this.prismaService.client.$transaction(
      async (transaction) => {
        await lockRoleIntegrityInvariants(transaction);
        const accounts = await transaction.$queryRaw<
          Array<{
            status: string;
            isTeacher: boolean;
            hasEffectiveRole: boolean;
          }>
        >(Prisma.sql`
          SELECT account.status::text AS status,
            EXISTS (
              SELECT 1
              FROM app.user_role AS assignment
              JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
              WHERE assignment.user_account_id = account.id
                AND assigned_role.role_code = 'TEACHER'
            ) AS "isTeacher",
            EXISTS (
              SELECT 1
              FROM app.user_role AS assignment
              JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
              WHERE assignment.user_account_id = account.id
                AND assigned_role.status = 'ENABLED'::app.role_status_e
                AND assigned_role.role_code IN ('SYSTEM_ADMIN', 'TEACHER')
            ) AS "hasEffectiveRole"
          FROM app.user_account AS account
          WHERE account.id = ${accountId}::uuid
          FOR UPDATE
        `);
        const account = accounts[0];
        if (!account?.isTeacher) throw new TeacherNotFoundError();
        if (account.status !== 'DISABLED') {
          throw new TeacherReactivationError(
            'TEACHER_REACTIVATION_NOT_ALLOWED',
            'Only disabled teachers can be reactivated.',
          );
        }
        if (!account.hasEffectiveRole) {
          throw new TeacherReactivationError(
            'TEACHER_EFFECTIVE_ROLE_REQUIRED',
            'A teacher must have at least one enabled role before reactivation.',
          );
        }

        const updated = await transaction.$executeRaw(Prisma.sql`
          UPDATE app.user_account
          SET status = 'ACTIVE'::app.user_status_e,
              email_verified = TRUE,
              updated_at = statement_timestamp()
          WHERE id = ${accountId}::uuid
            AND status = 'DISABLED'::app.user_status_e
        `);
        if (updated !== 1) {
          throw new TeacherReactivationError(
            'TEACHER_STATUS_TRANSITION_CONFLICT',
            'The teacher status changed. Refresh and retry.',
          );
        }
        return { accountId, status: 'ACTIVE' };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async disableTeacher(input: {
    accountId: string;
    actorUserId: string;
  }): Promise<{
    accountId: string;
    status: 'DISABLED';
    endedSessionIds: string[];
  }> {
    return this.prismaService.client.$transaction(
      async (transaction) => {
        await lockRoleIntegrityInvariants(transaction);
        const accounts = await transaction.$queryRaw<
          Array<{
            status: string;
            isTeacher: boolean;
            isEffectiveAdmin: boolean;
          }>
        >(Prisma.sql`
          SELECT account.status::text AS status,
            EXISTS (
              SELECT 1
              FROM app.user_role AS assignment
              JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
              WHERE assignment.user_account_id = account.id
                AND assigned_role.role_code = 'TEACHER'
            ) AS "isTeacher",
            account.status = 'ACTIVE'::app.user_status_e AND EXISTS (
              SELECT 1
              FROM app.user_role AS assignment
              JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
              WHERE assignment.user_account_id = account.id
                AND assigned_role.role_code = 'SYSTEM_ADMIN'
                AND assigned_role.status = 'ENABLED'::app.role_status_e
            ) AS "isEffectiveAdmin"
          FROM app.user_account AS account
          WHERE account.id = ${input.accountId}::uuid
          FOR UPDATE
        `);
        const account = accounts[0];
        if (!account?.isTeacher) throw new TeacherNotFoundError();
        if (account.status === 'DISABLED') {
          return {
            accountId: input.accountId,
            status: 'DISABLED',
            endedSessionIds: [],
          };
        }
        if (account.status !== 'ACTIVE') {
          throw new TeacherDeactivationError(
            'TEACHER_DEACTIVATION_NOT_ALLOWED',
            'Only active teachers can be disabled.',
          );
        }

        if (account.isEffectiveAdmin) {
          const remaining = await transaction.$queryRaw<
            Array<{ count: bigint }>
          >(
            Prisma.sql`
              SELECT COUNT(DISTINCT account.id)::bigint AS count
              FROM app.user_account AS account
              JOIN app.user_role AS assignment ON assignment.user_account_id = account.id
              JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
              WHERE account.status = 'ACTIVE'::app.user_status_e
                AND assigned_role.status = 'ENABLED'::app.role_status_e
                AND assigned_role.role_code = 'SYSTEM_ADMIN'
                AND account.id <> ${input.accountId}::uuid
            `,
          );
          if (remaining[0]?.count === undefined) {
            throw new Error(
              'The effective administrator count could not be verified.',
            );
          }
          if (remaining[0].count === 0n) {
            throw new TeacherDeactivationError(
              'LAST_EFFECTIVE_SYSTEM_ADMIN_REQUIRED',
              'At least one active system administrator must remain.',
            );
          }
        }

        const activityResult =
          await this.activityLifecycle.endHostedActivitiesInTransaction(
            transaction,
            {
              hostUserId: input.accountId,
              actorUserId: input.actorUserId,
              idempotencyPrefix: `teacher-disable:${input.accountId}`,
            },
          );

        await transaction.$executeRaw(Prisma.sql`
          UPDATE app.login_session
          SET status = 'REVOKED'::app.login_session_status_e,
              revoked_at = COALESCE(revoked_at, statement_timestamp())
          WHERE user_account_id = ${input.accountId}::uuid
            AND status = 'ACTIVE'::app.login_session_status_e
            AND revoked_at IS NULL
        `);

        await transaction.$executeRaw(Prisma.sql`
          UPDATE app.email_outbox
          SET status = 'CANCELLED',
              encrypted_payload = '', encryption_nonce = '', encryption_tag = '',
              locked_until = NULL, claim_token = NULL,
              updated_at = statement_timestamp()
          WHERE status = 'PENDING'
            AND related_id IN (
              SELECT id FROM app.one_time_link
              WHERE user_account_id = ${input.accountId}::uuid
                AND status = 'PENDING'::app.link_status_e
            )
        `);
        await transaction.$executeRaw(Prisma.sql`
          UPDATE app.one_time_link
          SET status = 'SUPERSEDED'::app.link_status_e,
              superseded_at = COALESCE(superseded_at, statement_timestamp())
          WHERE user_account_id = ${input.accountId}::uuid
            AND status = 'PENDING'::app.link_status_e
        `);

        const updated = await transaction.$executeRaw(Prisma.sql`
          UPDATE app.user_account
          SET status = 'DISABLED'::app.user_status_e,
              updated_at = statement_timestamp()
          WHERE id = ${input.accountId}::uuid
            AND status = 'ACTIVE'::app.user_status_e
        `);
        if (updated !== 1) {
          throw new TeacherDeactivationError(
            'TEACHER_STATUS_TRANSITION_CONFLICT',
            'The teacher status changed. Refresh and retry.',
          );
        }
        return {
          accountId: input.accountId,
          status: 'DISABLED',
          endedSessionIds: activityResult.endedSessionIds,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async resendTeacherInvitation(input: {
    accountId: string;
    expectedEmail: string;
    tokenHash: string;
    expiresAt: Date;
    mailPayload: EncryptedMailPayload;
  }): Promise<void> {
    await this.prismaService.client.$transaction(async (transaction) => {
      const accounts = await transaction.$queryRaw<
        Array<{ email: string; status: string; isTeacher: boolean }>
      >(Prisma.sql`
        SELECT account.email,
          account.status::text AS status,
          EXISTS (
            SELECT 1
            FROM app.user_role AS assignment
            JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
            WHERE assignment.user_account_id = account.id
              AND assigned_role.role_code = 'TEACHER'
          ) AS "isTeacher"
        FROM app.user_account AS account
        WHERE account.id = ${input.accountId}::uuid
        FOR UPDATE
      `);
      const account = accounts[0];
      if (!account?.isTeacher) throw new TeacherNotFoundError();
      if (account.status !== 'INVITED') {
        throw new TeacherInvitationNotAllowedError();
      }
      if (account.email.toLowerCase() !== input.expectedEmail.toLowerCase()) {
        throw new TeacherVersionConflictError();
      }

      const recentSend = await transaction.$queryRaw<Array<{ found: boolean }>>(
        Prisma.sql`
          SELECT EXISTS (
            SELECT 1
            FROM app.one_time_link
            WHERE user_account_id = ${input.accountId}::uuid
              AND kind IN (
                'INVITATION'::app.one_time_link_kind_e,
                'EMAIL_VERIFICATION'::app.one_time_link_kind_e
              )
              AND last_sent_at > statement_timestamp() - INTERVAL '60 seconds'
          ) AS found
        `,
      );
      if (recentSend[0]?.found) throw new TeacherEmailCooldownError();

      await transaction.$executeRaw(Prisma.sql`
        UPDATE app.email_outbox
        SET status = 'CANCELLED',
            encrypted_payload = '',
            encryption_nonce = '',
            encryption_tag = '',
            locked_until = NULL,
            claim_token = NULL,
            updated_at = statement_timestamp()
        WHERE related_id IN (
          SELECT id
          FROM app.one_time_link
          WHERE user_account_id = ${input.accountId}::uuid
            AND kind = 'INVITATION'::app.one_time_link_kind_e
            AND status = 'PENDING'::app.link_status_e
        )
          AND status IN ('PENDING', 'PROCESSING')
      `);
      await transaction.$executeRaw(Prisma.sql`
        UPDATE app.one_time_link
        SET status = 'SUPERSEDED'::app.link_status_e,
            superseded_at = statement_timestamp()
        WHERE user_account_id = ${input.accountId}::uuid
          AND kind = 'INVITATION'::app.one_time_link_kind_e
          AND status = 'PENDING'::app.link_status_e
          AND used_at IS NULL
          AND superseded_at IS NULL
      `);

      const links = await transaction.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          INSERT INTO app.one_time_link (
            user_account_id, kind, token_hash, status, expires_at, last_sent_at
          )
          VALUES (
            ${input.accountId}::uuid,
            'INVITATION'::app.one_time_link_kind_e,
            ${input.tokenHash},
            'PENDING'::app.link_status_e,
            ${input.expiresAt},
            statement_timestamp()
          )
          RETURNING id
        `,
      );
      const link = links[0];
      if (!link) throw new Error('Teacher invitation link was not created.');

      await transaction.$executeRaw(Prisma.sql`
        INSERT INTO app.email_outbox (
          purpose, related_id, encrypted_payload, encryption_nonce, encryption_tag
        )
        VALUES (
          'TEACHER_INVITATION',
          ${link.id}::uuid,
          ${input.mailPayload.encryptedPayload},
          ${input.mailPayload.encryptionNonce},
          ${input.mailPayload.encryptionTag}
        )
      `);
    });
  }

  async createTeacher(input: {
    email: string;
    name: string;
    accountName: string;
    phone: string | null;
    passwordHash: string;
    assignedBy: string;
    invitationTokenHash: string;
    invitationExpiresAt: Date;
    mailPayload: EncryptedMailPayload;
  }): Promise<CreatedTeacherAccount> {
    // 帳號、TEACHER 角色指派與邀請連結（含寄信工作）在同一筆交易完成；
    // 中途失敗時整筆回滾，不留下可登入或邀請失效中的半完成帳號。
    return this.prismaService.client.$transaction(async (transaction) => {
      await lockRoleIntegrityInvariants(transaction);
      // 以交易內 INSERT 攔截唯一性衝突（唯一索引不分大小寫），依違反的索引回報衝突欄位。
      const accountRows = await transaction.$queryRaw<
        Array<{ id: string; email: string }>
      >(Prisma.sql`
        INSERT INTO app.user_account (
          email, email_verified, password_hash, name, phone, account_name, status
        )
        VALUES (
          ${input.email},
          FALSE,
          ${input.passwordHash},
          ${input.name},
          ${input.phone},
          ${input.accountName},
          'INVITED'::app.user_status_e
        )
        RETURNING id, email
      `);
      const account = accountRows[0];
      if (!account) throw new Error('Teacher account was not created.');

      await transaction.$executeRaw(Prisma.sql`
        INSERT INTO app.user_role (user_account_id, role_id, assigned_by)
        SELECT ${account.id}::uuid, role.id, ${input.assignedBy}::uuid
        FROM app.role AS role
        WHERE role.role_code = 'TEACHER'
          AND role.status = 'ENABLED'::app.role_status_e
      `);
      const assignmentCount = await transaction.$queryRaw<
        Array<{ found: boolean }>
      >(Prisma.sql`
        SELECT EXISTS (
          SELECT 1 FROM app.user_role
          WHERE user_account_id = ${account.id}::uuid
        ) AS found
      `);
      // M03：正式帳號至少須有一個有效角色；TEACHER 角色停用或不存在時不得留下無角色帳號。
      if (!assignmentCount[0]?.found) {
        throw new Error('Teacher role assignment was not created.');
      }

      const linkRows = await transaction.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          INSERT INTO app.one_time_link (
            user_account_id, kind, token_hash, status, expires_at, last_sent_at
          )
          VALUES (
            ${account.id}::uuid,
            'INVITATION'::app.one_time_link_kind_e,
            ${input.invitationTokenHash},
            'PENDING'::app.link_status_e,
            ${input.invitationExpiresAt},
            statement_timestamp()
          )
          RETURNING id
        `,
      );
      const link = linkRows[0];
      if (!link) throw new Error('Invitation link was not created.');

      await transaction.$executeRaw(Prisma.sql`
        INSERT INTO app.email_outbox (
          purpose, related_id, encrypted_payload, encryption_nonce, encryption_tag
        )
        VALUES (
          'TEACHER_INVITATION',
          ${link.id}::uuid,
          ${input.mailPayload.encryptedPayload},
          ${input.mailPayload.encryptionNonce},
          ${input.mailPayload.encryptionTag}
        )
      `);

      return {
        accountId: account.id,
        email: account.email,
        name: input.name,
        accountName: input.accountName,
        inviteExpiresAt: input.invitationExpiresAt,
      };
    });
  }

  async replaceTeacherRoles(input: {
    accountId: string;
    roleCodes: TeacherManageableRoleCode[];
    assignedBy: string;
  }): Promise<{ accountId: string; roleCodes: TeacherManageableRoleCode[] }> {
    return this.prismaService.client.$transaction(
      async (transaction) => {
        // Serialize all role/account lifecycle writers before checking global predicates.
        await lockRoleIntegrityInvariants(transaction);

        const accountRows = await transaction.$queryRaw<
          Array<{ id: string; status: string }>
        >(Prisma.sql`
          SELECT id, status::text AS status
          FROM app.user_account
          WHERE id = ${input.accountId}::uuid
          FOR UPDATE
        `);
        const account = accountRows[0];
        if (!account) {
          throw new AccountRoleAssignmentError(
            'ACCOUNT_NOT_FOUND',
            'The requested account does not exist.',
            'not-found',
          );
        }
        if (account.status === 'DISABLED') {
          throw new AccountRoleAssignmentError(
            'DISABLED_ACCOUNT_ROLE_CHANGE',
            'Roles cannot be changed for a disabled account.',
            'conflict',
          );
        }

        const roles = await transaction.role.findMany({
          where: { role_code: { in: input.roleCodes } },
          select: { id: true, role_code: true, status: true },
        });
        if (roles.length !== input.roleCodes.length) {
          throw new AccountRoleAssignmentError(
            'ROLE_NOT_FOUND',
            'One or more requested roles do not exist.',
            'not-found',
          );
        }
        const disabledRole = roles.find((role) => role.status !== 'ENABLED');
        if (disabledRole) {
          throw new AccountRoleAssignmentError(
            'ROLE_NOT_ENABLED',
            'Only enabled roles can be assigned.',
            'conflict',
          );
        }

        const currentAssignments = await transaction.user_role.findMany({
          where: { user_account_id: input.accountId },
          include: {
            role: { select: { id: true, role_code: true, status: true } },
          },
        });
        const requestedRoleCodes = new Set(input.roleCodes);
        const currentlyHasSystemAdmin = currentAssignments.some(
          (assignment) =>
            assignment.role.role_code === 'SYSTEM_ADMIN' &&
            assignment.role.status === 'ENABLED',
        );
        if (
          input.accountId === input.assignedBy &&
          !currentlyHasSystemAdmin &&
          requestedRoleCodes.has('SYSTEM_ADMIN')
        ) {
          throw new AccountRoleAssignmentError(
            'SELF_ROLE_ESCALATION_FORBIDDEN',
            'You cannot assign SYSTEM_ADMIN to your own account.',
            'forbidden',
          );
        }

        if (roles.length === 0) {
          throw new AccountRoleAssignmentError(
            'ACCOUNT_REQUIRES_EFFECTIVE_ROLE',
            'An account must retain at least one enabled role.',
            'conflict',
          );
        }

        if (
          account.status === 'ACTIVE' &&
          currentlyHasSystemAdmin &&
          !requestedRoleCodes.has('SYSTEM_ADMIN')
        ) {
          const otherAdministrators = await transaction.$queryRaw<
            Array<{ count: bigint }>
          >(Prisma.sql`
            SELECT COUNT(DISTINCT account.id)::bigint AS count
            FROM app.user_account AS account
            JOIN app.user_role AS assignment
              ON assignment.user_account_id = account.id
            JOIN app.role AS assigned_role ON assigned_role.id = assignment.role_id
            WHERE account.status = 'ACTIVE'::app.user_status_e
              AND assigned_role.role_code = 'SYSTEM_ADMIN'
              AND assigned_role.status = 'ENABLED'::app.role_status_e
              AND account.id <> ${input.accountId}::uuid
          `);
          const remainingAdministratorCount = otherAdministrators[0]?.count;
          if (remainingAdministratorCount === undefined) {
            throw new Error(
              'The effective administrator count could not be verified.',
            );
          }
          if (remainingAdministratorCount === 0n) {
            throw new AccountRoleAssignmentError(
              'LAST_EFFECTIVE_SYSTEM_ADMIN_REQUIRED',
              'At least one active system administrator must remain.',
              'conflict',
            );
          }
        }

        const requestedRoleIds = roles.map((role) => role.id);
        await transaction.user_role.deleteMany({
          where: requestedRoleIds.length
            ? {
                user_account_id: input.accountId,
                role_id: { notIn: requestedRoleIds },
              }
            : { user_account_id: input.accountId },
        });

        const currentRoleIds = new Set(
          currentAssignments.map((assignment) => assignment.role_id),
        );
        const newRoles = roles.filter((role) => !currentRoleIds.has(role.id));
        if (newRoles.length > 0) {
          await transaction.user_role.createMany({
            data: newRoles.map((role) => ({
              user_account_id: input.accountId,
              role_id: role.id,
              assigned_by: input.assignedBy,
            })),
            skipDuplicates: true,
          });
        }

        return {
          accountId: input.accountId,
          roleCodes: [...input.roleCodes].sort(),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async executeTeacherBatch(input: {
    idempotencyKey: string;
    operation: TeacherBatchOperation;
    items: TeacherBatchRequestDto['items'];
    actorUserId: string;
    invitationMaterials?: Array<{
      accountId: string;
      tokenHash: string;
      expiresAt: Date;
      mailPayload: EncryptedMailPayload;
    }>;
  }): Promise<TeacherBatchResult> {
    const items = [...input.items]
      .map((item) => ({
        accountId: item.accountId.toLowerCase(),
        ...(item.roleCodes ? { roleCodes: [...item.roleCodes].sort() } : {}),
      }))
      .sort((left, right) => left.accountId.localeCompare(right.accountId));
    const canonicalRequest = JSON.stringify({
      operation: input.operation,
      items,
    });
    const existing = await this.findBatchOperation(input.idempotencyKey);
    let batchId: string;
    if (existing) {
      const replay = this.resolveBatchReplayValue(
        existing,
        canonicalRequest,
        input.actorUserId,
      );
      if (replay) return replay;
      batchId = existing.id;
    } else {
      const batchType = {
        ENABLE: 'ACCOUNT_ENABLE',
        DISABLE: 'ACCOUNT_DISABLE',
        RESEND_INVITATION: 'INVITE_RESEND',
        ROLE_ASSIGN: 'ROLE_ASSIGN',
      }[input.operation];
      const claimRows = await this.prismaService.client.$queryRaw<
        Array<{ id: string }>
      >(
        Prisma.sql`
          INSERT INTO app.batch_operation (
            idempotency_key, batch_type, item_count, status, payload, created_by
          ) VALUES (
            ${input.idempotencyKey},
            ${batchType}::app.batch_type_e,
            ${items.length},
            'SUBMITTED'::app.batch_status_e,
            ${JSON.stringify({ request: canonicalRequest })}::jsonb,
            ${input.actorUserId}::uuid
          )
          ON CONFLICT (idempotency_key) DO NOTHING
          RETURNING id::text AS id
        `,
      );
      if (claimRows[0]) {
        batchId = claimRows[0].id;
      } else {
        const duplicate = await this.findBatchOperation(input.idempotencyKey);
        if (!duplicate)
          throw new Error('The batch idempotency claim could not be read.');
        const replay = this.resolveBatchReplayValue(
          duplicate,
          canonicalRequest,
          input.actorUserId,
        );
        if (replay) return replay;
        batchId = duplicate.id;
      }
    }

    let stage: 'activity_cleanup' | 'transaction' = 'activity_cleanup';
    try {
      if (input.operation === 'DISABLE') {
        for (const item of items) {
          await this.activityLifecycle.endHostedActivitiesForBatch({
            hostUserId: item.accountId,
            actorUserId: input.actorUserId,
            idempotencyPrefix: `teacher-batch:${input.idempotencyKey}`,
          });
        }
      }
      stage = 'transaction';
      return await this.prismaService.client.$transaction(
        async (transaction) => {
          await lockRoleIntegrityInvariants(transaction);
          const batchRows = await transaction.$queryRaw<
            Array<{
              id: string;
              status: string;
              createdBy: string;
              payload: Prisma.JsonValue;
            }>
          >(Prisma.sql`
            SELECT id::text AS id,
              status::text AS status,
              created_by::text AS "createdBy",
              payload
            FROM app.batch_operation
            WHERE id = ${batchId}::uuid
            FOR UPDATE
          `);
          const batch = batchRows[0];
          if (!batch)
            throw new Error('The claimed batch operation disappeared.');
          const replay = this.resolveBatchReplayValue(
            batch,
            canonicalRequest,
            input.actorUserId,
          );
          if (replay) return replay;

          const accountIds = items.map((item) => item.accountId);
          const lockedAccounts = await transaction.$queryRaw<
            Array<{ id: string; status: string }>
          >(Prisma.sql`
            SELECT id::text AS id, status::text AS status
            FROM app.user_account
            WHERE id = ANY(${accountIds}::uuid[])
            ORDER BY id
            FOR UPDATE
          `);
          if (lockedAccounts.length !== accountIds.length) {
            throw new TeacherBatchOperationError(
              'TEACHER_NOT_FOUND',
              'One or more teachers do not exist.',
              404,
            );
          }
          const assignmentRows = await transaction.$queryRaw<
            Array<{
              accountId: string;
              roleId: string;
              roleCode: string;
              roleStatus: string;
            }>
          >(Prisma.sql`
            SELECT assignment.user_account_id::text AS "accountId",
              role.id::text AS "roleId",
              role.role_code AS "roleCode",
              role.status::text AS "roleStatus"
            FROM app.user_role assignment
            JOIN app.role role ON role.id = assignment.role_id
            WHERE assignment.user_account_id = ANY(${accountIds}::uuid[])
            ORDER BY assignment.user_account_id, role.role_code
          `);
          const accounts = lockedAccounts.map((account) => ({
            ...account,
            roles: assignmentRows.filter(
              (assignment) => assignment.accountId === account.id,
            ),
          }));
          if (
            accounts.some(
              (account) =>
                !account.roles.some((role) => role.roleCode === 'TEACHER'),
            )
          ) {
            throw new TeacherBatchOperationError(
              'TEACHER_NOT_FOUND',
              'One or more teachers do not exist.',
              404,
            );
          }

          const roleCodes = [
            ...new Set(items.flatMap((item) => item.roleCodes ?? [])),
          ];
          const requestedRoles = roleCodes.length
            ? await transaction.$queryRaw<
                Array<{
                  roleCode: TeacherManageableRoleCode;
                  roleId: string;
                  status: string;
                }>
              >(Prisma.sql`
                SELECT role_code AS "roleCode", id::text AS "roleId", status::text AS status
                FROM app.role
                WHERE role_code = ANY(${roleCodes}::text[])
              `)
            : [];
          if (requestedRoles.length !== roleCodes.length) {
            throw new TeacherBatchOperationError(
              'ROLE_NOT_FOUND',
              'One or more requested roles do not exist.',
              404,
            );
          }
          if (requestedRoles.some((role) => role.status !== 'ENABLED')) {
            throw new TeacherBatchOperationError(
              'ROLE_NOT_ENABLED',
              'Only enabled roles can be assigned.',
              409,
            );
          }

          const activeAdminCountRows = await transaction.$queryRaw<
            Array<{ count: bigint }>
          >(Prisma.sql`
            SELECT COUNT(DISTINCT account.id)::bigint AS count
            FROM app.user_account account
            JOIN app.user_role assignment ON assignment.user_account_id = account.id
            JOIN app.role role ON role.id = assignment.role_id
            WHERE account.status = 'ACTIVE'::app.user_status_e
              AND role.status = 'ENABLED'::app.role_status_e
              AND role.role_code = 'SYSTEM_ADMIN'
          `);
          let resultingAdminCount = Number(
            activeAdminCountRows[0]?.count ?? 0n,
          );
          if (!Number.isSafeInteger(resultingAdminCount)) {
            throw new Error(
              'The effective administrator count could not be verified.',
            );
          }

          const accountById = new Map(
            accounts.map((account) => [account.id, account]),
          );
          for (const item of items) {
            const account = accountById.get(item.accountId);
            if (!account)
              throw new TeacherBatchOperationError(
                'TEACHER_NOT_FOUND',
                'A teacher does not exist.',
                404,
              );
            const hasAdmin = account.roles.some(
              (role) =>
                role.roleCode === 'SYSTEM_ADMIN' &&
                role.roleStatus === 'ENABLED',
            );
            let finalStatus = account.status;
            let finalRoleCodes = account.roles
              .filter((role) => role.roleStatus === 'ENABLED')
              .map((role) => role.roleCode);

            if (input.operation === 'ENABLE') {
              if (account.status !== 'DISABLED')
                throw new TeacherBatchOperationError(
                  'TEACHER_BATCH_STATE_CONFLICT',
                  'Only disabled teachers can be enabled.',
                  409,
                );
              if (finalRoleCodes.length === 0)
                throw new TeacherBatchOperationError(
                  'TEACHER_EFFECTIVE_ROLE_REQUIRED',
                  'A teacher must have an enabled role before reactivation.',
                  409,
                );
              finalStatus = 'ACTIVE';
            } else if (input.operation === 'DISABLE') {
              if (account.status !== 'ACTIVE')
                throw new TeacherBatchOperationError(
                  'TEACHER_BATCH_STATE_CONFLICT',
                  'Only active teachers can be disabled.',
                  409,
                );
              finalStatus = 'DISABLED';
            } else if (input.operation === 'RESEND_INVITATION') {
              if (account.status !== 'INVITED')
                throw new TeacherBatchOperationError(
                  'TEACHER_INVITATION_NOT_ALLOWED',
                  'Only invited teachers can receive a new invitation.',
                  409,
                );
            } else {
              if (account.status === 'DISABLED')
                throw new TeacherBatchOperationError(
                  'DISABLED_ACCOUNT_ROLE_CHANGE',
                  'Roles cannot be changed for a disabled account.',
                  409,
                );
              finalRoleCodes = item.roleCodes ?? [];
              if (finalRoleCodes.length === 0)
                throw new TeacherBatchOperationError(
                  'ACCOUNT_REQUIRES_EFFECTIVE_ROLE',
                  'An account must retain at least one enabled role.',
                  409,
                );
              if (
                item.accountId === input.actorUserId &&
                !hasAdmin &&
                finalRoleCodes.includes('SYSTEM_ADMIN')
              ) {
                throw new TeacherBatchOperationError(
                  'SELF_ROLE_ESCALATION_FORBIDDEN',
                  'You cannot assign SYSTEM_ADMIN to your own account.',
                  403,
                );
              }
            }

            const willBeActiveAdmin =
              finalStatus === 'ACTIVE' &&
              finalRoleCodes.includes('SYSTEM_ADMIN');
            const wasActiveAdmin = account.status === 'ACTIVE' && hasAdmin;
            if (wasActiveAdmin && !willBeActiveAdmin) resultingAdminCount -= 1;
            if (!wasActiveAdmin && willBeActiveAdmin) resultingAdminCount += 1;

            if (input.operation === 'RESEND_INVITATION') {
              const recent = await transaction.$queryRaw<
                Array<{ found: boolean }>
              >(Prisma.sql`
                SELECT EXISTS (
                  SELECT 1 FROM app.one_time_link
                  WHERE user_account_id = ${item.accountId}::uuid
                    AND last_sent_at > statement_timestamp() - INTERVAL '60 seconds'
                ) AS found
              `);
              if (recent[0]?.found)
                throw new TeacherBatchOperationError(
                  'EMAIL_SEND_COOLDOWN',
                  'An invitation or verification email was recently sent.',
                  429,
                );
            }
          }
          if (resultingAdminCount < 1) {
            throw new TeacherBatchOperationError(
              'LAST_EFFECTIVE_SYSTEM_ADMIN_REQUIRED',
              'At least one active system administrator must remain.',
              409,
            );
          }

          if (input.operation === 'ENABLE') {
            for (const item of items) {
              await transaction.$executeRaw(Prisma.sql`
                UPDATE app.user_account SET status = 'ACTIVE'::app.user_status_e,
                  updated_at = statement_timestamp()
                WHERE id = ${item.accountId}::uuid AND status = 'DISABLED'::app.user_status_e
              `);
            }
          } else if (input.operation === 'DISABLE') {
            for (const item of items) {
              await this.disableAccountInTransaction(
                transaction,
                item.accountId,
              );
            }
          } else if (input.operation === 'RESEND_INVITATION') {
            for (const item of items) {
              const material = input.invitationMaterials?.find(
                (entry) => entry.accountId === item.accountId,
              );
              if (!material)
                throw new TeacherBatchOperationError(
                  'INVITATION_MATERIAL_MISSING',
                  'Invitation preparation failed.',
                  503,
                );
              await this.resendInvitationInTransaction(transaction, material);
            }
          } else {
            for (const item of items) {
              const roleIds = requestedRoles
                .filter((role) => item.roleCodes?.includes(role.roleCode))
                .map((role) => role.roleId);
              await transaction.$executeRaw(Prisma.sql`
                DELETE FROM app.user_role
                WHERE user_account_id = ${item.accountId}::uuid
                  AND role_id <> ALL(${roleIds}::uuid[])
              `);
              for (const role of requestedRoles.filter((candidate) =>
                item.roleCodes?.includes(candidate.roleCode),
              )) {
                await transaction.$executeRaw(Prisma.sql`
                  INSERT INTO app.user_role (user_account_id, role_id, assigned_by)
                  VALUES (${item.accountId}::uuid, ${role.roleId}::uuid, ${input.actorUserId}::uuid)
                  ON CONFLICT (user_account_id, role_id) DO NOTHING
                `);
              }
            }
          }

          if (input.operation === 'DISABLE') {
            await transaction.$executeRaw(Prisma.sql`
              INSERT INTO app.activity_event_log (actor_user_id, kind, detail, idempotency_key)
              VALUES (
                ${input.actorUserId}::uuid,
                'ACCOUNT_BATCH'::app.event_kind_e,
                jsonb_build_object('batchId', ${batchId}::uuid, 'operation', ${input.operation}::text, 'itemCount', ${items.length}::integer),
                ${`teacher-batch:${input.idempotencyKey}:account-event`}
              )
              ON CONFLICT (idempotency_key) DO NOTHING
            `);
          }

          const response: TeacherBatchResult = {
            batchId,
            operation: input.operation,
            status: 'COMPLETED',
            itemCount: items.length,
            items: items.map((item) => ({
              accountId: item.accountId,
              status: 'APPLIED' as const,
            })),
          };
          await transaction.$executeRaw(Prisma.sql`
            UPDATE app.batch_operation
            SET status = 'COMPLETED'::app.batch_status_e,
                payload = ${JSON.stringify({ request: canonicalRequest, response })}::jsonb,
                completed_at = statement_timestamp()
            WHERE id = ${batchId}::uuid
          `);
          return response;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      const failure =
        error instanceof TeacherBatchOperationError
          ? error
          : new TeacherBatchOperationError(
              'TEACHER_BATCH_UNAVAILABLE',
              'The batch operation could not be completed. Retry later.',
              503,
            );
      if (
        failure.statusCode === 503 &&
        !(failure instanceof ReplayedTeacherBatchOperationError)
      ) {
        const code =
          failure.code === 'INVITATION_MATERIAL_MISSING' ||
          failure.code === 'INVITATION_QUEUE_FAILED'
            ? failure.code
            : 'TEACHER_BATCH_UNAVAILABLE';
        this.logger.error(
          `Teacher batch operation failed: stage=${stage} code=${code} reason=batch_execution_failed.`,
        );
      }
      await this.persistBatchFailure(batchId, canonicalRequest, failure);
      throw failure;
    }
  }

  private async findBatchOperation(idempotencyKey: string) {
    const rows = await this.prismaService.client.$queryRaw<
      Array<{
        id: string;
        status: string;
        createdBy: string;
        payload: Prisma.JsonValue;
      }>
    >(Prisma.sql`
      SELECT id::text AS id, status::text AS status,
        created_by::text AS "createdBy", payload
      FROM app.batch_operation
      WHERE idempotency_key = ${idempotencyKey}
    `);
    return rows[0];
  }

  private resolveBatchReplayValue(
    batch: {
      id: string;
      status: string;
      createdBy: string;
      payload: Prisma.JsonValue;
    },
    canonicalRequest: string,
    actorUserId: string,
  ): TeacherBatchResult | null {
    if (batch.createdBy !== actorUserId) {
      throw new TeacherBatchOperationError(
        'IDEMPOTENCY_KEY_ACTOR_MISMATCH',
        'This idempotency key is already bound to another operator.',
        409,
      );
    }
    const payload =
      batch.payload &&
      typeof batch.payload === 'object' &&
      !Array.isArray(batch.payload)
        ? (batch.payload as Record<string, Prisma.JsonValue>)
        : {};
    if (payload.request !== canonicalRequest) {
      throw new TeacherBatchOperationError(
        'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
        'The idempotency key was already used with different batch content.',
        409,
      );
    }
    if (
      batch.status === 'COMPLETED' &&
      payload.response &&
      typeof payload.response === 'object' &&
      !Array.isArray(payload.response)
    ) {
      return payload.response as unknown as TeacherBatchResult;
    }
    if (
      batch.status === 'FAILED' &&
      payload.failure &&
      typeof payload.failure === 'object' &&
      !Array.isArray(payload.failure)
    ) {
      const failure = payload.failure as Record<string, Prisma.JsonValue>;
      throw new ReplayedTeacherBatchOperationError(
        String(failure.code),
        String(failure.message),
        Number(failure.status) as 400 | 403 | 404 | 409 | 429 | 503,
      );
    }
    return null;
  }

  private async persistBatchFailure(
    batchId: string,
    canonicalRequest: string,
    failure: TeacherBatchOperationError,
  ) {
    await this.prismaService.client.$executeRaw(Prisma.sql`
      UPDATE app.batch_operation
      SET status = 'FAILED'::app.batch_status_e,
          payload = ${JSON.stringify({
            request: canonicalRequest,
            failure: {
              code: failure.code,
              message: failure.message,
              status: failure.statusCode,
            },
          })}::jsonb,
          completed_at = statement_timestamp()
      WHERE id = ${batchId}::uuid
        AND status = 'SUBMITTED'::app.batch_status_e
    `);
  }

  private async disableAccountInTransaction(
    transaction: Prisma.TransactionClient,
    accountId: string,
  ) {
    await transaction.$executeRaw(Prisma.sql`
      UPDATE app.login_session
      SET status = 'REVOKED'::app.login_session_status_e,
          revoked_at = COALESCE(revoked_at, statement_timestamp())
      WHERE user_account_id = ${accountId}::uuid
        AND status = 'ACTIVE'::app.login_session_status_e
        AND revoked_at IS NULL
    `);
    await transaction.$executeRaw(Prisma.sql`
      UPDATE app.email_outbox
      SET status = 'CANCELLED', encrypted_payload = '', encryption_nonce = '', encryption_tag = '',
          locked_until = NULL, claim_token = NULL, updated_at = statement_timestamp()
      WHERE status = 'PENDING'
        AND related_id IN (
          SELECT id FROM app.one_time_link
          WHERE user_account_id = ${accountId}::uuid
            AND status = 'PENDING'::app.link_status_e
        )
    `);
    await transaction.$executeRaw(Prisma.sql`
      UPDATE app.one_time_link
      SET status = 'SUPERSEDED'::app.link_status_e,
          superseded_at = COALESCE(superseded_at, statement_timestamp())
      WHERE user_account_id = ${accountId}::uuid
        AND status = 'PENDING'::app.link_status_e
    `);
    await transaction.$executeRaw(Prisma.sql`
      UPDATE app.user_account
      SET status = 'DISABLED'::app.user_status_e,
          updated_at = statement_timestamp()
      WHERE id = ${accountId}::uuid
        AND status = 'ACTIVE'::app.user_status_e
    `);
  }

  private async resendInvitationInTransaction(
    transaction: Prisma.TransactionClient,
    input: {
      accountId: string;
      tokenHash: string;
      expiresAt: Date;
      mailPayload: EncryptedMailPayload;
    },
  ) {
    const links = await transaction.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      UPDATE app.one_time_link
      SET status = 'SUPERSEDED'::app.link_status_e,
          superseded_at = COALESCE(superseded_at, statement_timestamp())
      WHERE user_account_id = ${input.accountId}::uuid
        AND kind = 'INVITATION'::app.one_time_link_kind_e
        AND status = 'PENDING'::app.link_status_e
      RETURNING id::text AS id
    `);
    if (links.length) {
      await transaction.$executeRaw(Prisma.sql`
        UPDATE app.email_outbox
        SET status = 'CANCELLED', encrypted_payload = '', encryption_nonce = '', encryption_tag = '',
            locked_until = NULL, claim_token = NULL, updated_at = statement_timestamp()
        WHERE status = 'PENDING' AND related_id = ANY(${links.map((link) => link.id)}::uuid[])
      `);
    }
    const inserted = await transaction.$queryRaw<
      Array<{ id: string }>
    >(Prisma.sql`
      INSERT INTO app.one_time_link (
        user_account_id, kind, token_hash, status, expires_at, last_sent_at
      ) VALUES (
        ${input.accountId}::uuid,
        'INVITATION'::app.one_time_link_kind_e,
        ${input.tokenHash},
        'PENDING'::app.link_status_e,
        ${input.expiresAt},
        statement_timestamp()
      ) RETURNING id::text AS id
    `);
    const link = inserted[0];
    if (!link)
      throw new TeacherBatchOperationError(
        'INVITATION_QUEUE_FAILED',
        'The invitation could not be queued.',
        503,
      );
    await transaction.$executeRaw(Prisma.sql`
      INSERT INTO app.email_outbox (purpose, related_id, encrypted_payload, encryption_nonce, encryption_tag)
      VALUES (
        'TEACHER_INVITATION', ${link.id}::uuid,
        ${input.mailPayload.encryptedPayload},
        ${input.mailPayload.encryptionNonce},
        ${input.mailPayload.encryptionTag}
      )
    `);
  }
}

export interface TeacherBatchResult {
  batchId: string;
  operation: TeacherBatchOperation;
  status: 'COMPLETED';
  itemCount: number;
  items: Array<{ accountId: string; status: 'APPLIED' }>;
}

export class TeacherBatchOperationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: 400 | 403 | 404 | 409 | 429 | 503,
  ) {
    super(message);
  }
}

// A stored failure can also be replayed from inside the execution transaction.
class ReplayedTeacherBatchOperationError extends TeacherBatchOperationError {}

export class TeacherNotFoundError extends Error {}
export class TeacherVersionConflictError extends Error {}
export class TeacherEmailConflictError extends Error {}
export class TeacherAccountNameConflictError extends Error {}
export class TeacherEmailCooldownError extends Error {}
export class TeacherInvitationNotAllowedError extends Error {}

export class TeacherActivationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class TeacherReactivationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class TeacherDeactivationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class AccountRoleAssignmentError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly kind: 'not-found' | 'conflict' | 'forbidden',
  ) {
    super(message);
  }
}

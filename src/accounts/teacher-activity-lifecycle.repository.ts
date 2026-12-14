import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-app/client';
import { PrismaService } from '../database/prisma.service';

export interface EndHostedActivitiesResult {
  endedSessionIds: string[];
}

/**
 * Minimal M07 lifecycle boundary used by M03 account deactivation.
 * It owns session-ending state changes; callers own the surrounding account
 * authorization, account-state transition, and transaction boundary.
 */
@Injectable()
export class TeacherActivityLifecycleRepository {
  constructor(private readonly prismaService: PrismaService) {}

  async endHostedActivitiesInTransaction(
    transaction: Prisma.TransactionClient,
    input: {
      hostUserId: string;
      actorUserId: string;
      idempotencyPrefix: string;
    },
  ): Promise<EndHostedActivitiesResult> {
    const sessions = await transaction.$queryRaw<
      Array<{ id: string }>
    >(Prisma.sql`
      SELECT id::text AS id
      FROM app.teaching_session
      WHERE host_user_id = ${input.hostUserId}::uuid
        AND status = 'IN_PROGRESS'::app.activity_status_e
      ORDER BY id
      FOR UPDATE
    `);

    const endedSessionIds: string[] = [];
    for (const session of sessions) {
      await this.endSessionInTransaction(transaction, {
        sessionId: session.id,
        actorUserId: input.actorUserId,
        idempotencyKey: `${input.idempotencyPrefix}:session:${session.id}`,
      });
      endedSessionIds.push(session.id);
    }
    return { endedSessionIds };
  }

  /**
   * Batch-disable semantics intentionally preserve successful irreversible
   * activity endings if a later account/role write fails. End each hosted
   * activity in its own transaction; the caller then applies all account
   * changes in one separate all-or-nothing transaction.
   */
  async endHostedActivitiesForBatch(input: {
    hostUserId: string;
    actorUserId: string;
    idempotencyPrefix: string;
  }): Promise<EndHostedActivitiesResult> {
    const sessions = await this.prismaService.client.$queryRaw<
      Array<{ id: string }>
    >(
      Prisma.sql`
        SELECT id::text AS id
        FROM app.teaching_session
        WHERE host_user_id = ${input.hostUserId}::uuid
          AND status = 'IN_PROGRESS'::app.activity_status_e
        ORDER BY id
      `,
    );

    const endedSessionIds: string[] = [];
    for (const session of sessions) {
      await this.prismaService.client.$transaction(
        async (transaction) => {
          const ended = await this.endSessionInTransaction(transaction, {
            sessionId: session.id,
            actorUserId: input.actorUserId,
            idempotencyKey: `${input.idempotencyPrefix}:session:${session.id}`,
          });
          if (ended) endedSessionIds.push(session.id);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    }
    return { endedSessionIds };
  }

  private async endSessionInTransaction(
    transaction: Prisma.TransactionClient,
    input: { sessionId: string; actorUserId: string; idempotencyKey: string },
  ): Promise<boolean> {
    const rows = await transaction.$queryRaw<
      Array<{ status: string }>
    >(Prisma.sql`
      SELECT status::text AS status
      FROM app.teaching_session
      WHERE id = ${input.sessionId}::uuid
      FOR UPDATE
    `);
    const session = rows[0];
    if (!session || session.status === 'ENDED') return false;
    if (session.status !== 'IN_PROGRESS') return false;

    const leases = await transaction.$queryRaw<
      Array<{ id: string }>
    >(Prisma.sql`
      SELECT id::text AS id
      FROM app.control_lease
      WHERE session_id = ${input.sessionId}::uuid
        AND released_at IS NULL
      ORDER BY id
      FOR UPDATE
    `);

    await transaction.$executeRaw(Prisma.sql`
      UPDATE app.session_question
      SET control_status = 'ANSWER_STOPPED'::app.question_control_status_e,
          closed_at = COALESCE(closed_at, statement_timestamp())
      WHERE session_id = ${input.sessionId}::uuid
        AND control_status = 'OPEN'::app.question_control_status_e
    `);

    await transaction.$executeRaw(Prisma.sql`
      UPDATE app.session_join_info
      SET is_active = FALSE,
          revoked_at = COALESCE(revoked_at, statement_timestamp())
      WHERE session_id = ${input.sessionId}::uuid
        AND is_active = TRUE
    `);

    await transaction.$executeRaw(Prisma.sql`
      UPDATE app.participant_credential
      SET revoked_at = COALESCE(revoked_at, statement_timestamp())
      WHERE participant_id IN (
        SELECT id FROM app.participant WHERE session_id = ${input.sessionId}::uuid
      )
        AND revoked_at IS NULL
    `);

    for (const lease of leases) {
      await transaction.$executeRaw(Prisma.sql`
        UPDATE app.control_lease
        SET released_at = COALESCE(released_at, statement_timestamp())
        WHERE id = ${lease.id}::uuid
          AND released_at IS NULL
      `);
      await transaction.$executeRaw(Prisma.sql`
        UPDATE app.teaching_session
        SET current_lease_id = NULL,
            updated_at = statement_timestamp()
        WHERE id = ${input.sessionId}::uuid
          AND current_lease_id = ${lease.id}::uuid
      `);
      await transaction.$executeRaw(Prisma.sql`
        INSERT INTO app.activity_event_log (
          session_id, actor_user_id, kind, detail, idempotency_key
        )
        VALUES (
          ${input.sessionId}::uuid,
          ${input.actorUserId}::uuid,
          'LEASE_RELEASED'::app.event_kind_e,
          jsonb_build_object('reason', 'TEACHER_ACCOUNT_DISABLED'),
          ${`${input.idempotencyKey}:lease:${lease.id}`}
        )
        ON CONFLICT (idempotency_key) DO NOTHING
      `);
    }

    await transaction.$executeRaw(Prisma.sql`
      UPDATE app.teaching_session
      SET status = 'ENDED'::app.activity_status_e,
          ended_at = COALESCE(ended_at, statement_timestamp()),
          current_lease_id = NULL,
          current_question_id = NULL,
          projection_state = 'SAFE_STANDBY'::app.projection_state_e,
          updated_at = statement_timestamp()
      WHERE id = ${input.sessionId}::uuid
        AND status = 'IN_PROGRESS'::app.activity_status_e
    `);

    await transaction.$executeRaw(Prisma.sql`
      INSERT INTO app.activity_event_log (
        session_id, actor_user_id, kind, detail, idempotency_key
      )
      VALUES (
        ${input.sessionId}::uuid,
        ${input.actorUserId}::uuid,
        'SESSION_ENDED'::app.event_kind_e,
        jsonb_build_object('reason', 'TEACHER_ACCOUNT_DISABLED'),
        ${input.idempotencyKey}
      )
      ON CONFLICT (idempotency_key) DO NOTHING
    `);
    return true;
  }
}

import { Injectable } from '@nestjs/common';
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

const TEACHER_SORT_SQL: Record<TeacherSortField, string> = {
  createdAt: 'account.created_at',
  name: 'account.name',
  accountName: 'account.account_name',
  email: 'account.email',
  status: 'account.status',
};

@Injectable()
export class AccountsRepository {
  constructor(private readonly prismaService: PrismaService) {}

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
}

export class TeacherNotFoundError extends Error {}
export class TeacherVersionConflictError extends Error {}
export class TeacherEmailConflictError extends Error {}
export class TeacherAccountNameConflictError extends Error {}
export class TeacherEmailCooldownError extends Error {}
export class TeacherInvitationNotAllowedError extends Error {}

export class TeacherReactivationError extends Error {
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

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  HttpException,
  HttpStatus,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import { PasswordResetService } from '../auth/password-reset.service';
import { MODULE_PERMISSION_CODES } from '../permissions/permission-action-map';
import { Prisma } from '../../generated/prisma-app/client';
import { AuthSecurityService } from '../auth/auth-security.service';
import {
  EncryptedMailPayload,
  ResetMailService,
} from '../auth/reset-mail.service';
import {
  AccountRoleAssignmentError,
  AccountsRepository,
  TeacherAccountNameConflictError,
  TeacherEmailConflictError,
  TeacherEmailCooldownError,
  TeacherInvitationNotAllowedError,
  TeacherActivationError,
  TeacherDeactivationError,
  TeacherBatchOperationError,
  TeacherBatchResult,
  TeacherNotFoundError,
  TeacherReactivationError,
  TeacherVersionConflictError,
} from './accounts.repository';
import { CreateTeacherDto } from './create-teacher.dto';
import { TeacherQueryDto } from './teacher-query.dto';
import { TeacherActivityQueryDto } from './teacher-activity-query.dto';
import { TeacherBatchRequestDto } from './teacher-batch.dto';
import { UpdateTeacherDto } from './update-teacher.dto';
import {
  TeacherManageableRoleCode,
  UpdateTeacherRolesDto,
} from './update-teacher-roles.dto';

export const TEACHER_READ_PERMISSION = MODULE_PERMISSION_CODES.M03_READ;
export const TEACHER_MANAGE_PERMISSION = MODULE_PERMISSION_CODES.M03_WRITE;
export const INVITATION_VALIDITY_DAYS = 7;
export const EMAIL_VERIFICATION_VALIDITY_DAYS = 7;
export const TEACHER_MAX_OFFSET = 100_000;

export interface CreatedTeacher {
  accountId: string;
  status: 'INVITED';
  name: string;
  accountName: string;
  email: string;
  roles: ['TEACHER'];
  inviteExpiresAt: string;
}

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);
  private dummyPasswordHash?: Promise<string>;

  constructor(
    private readonly repository: AccountsRepository,
    private readonly security: AuthSecurityService,
    private readonly mail: ResetMailService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  async listTeachers(input: TeacherQueryDto, permissionCodes: string[]) {
    if (!permissionCodes.includes(TEACHER_READ_PERMISSION)) {
      throw this.permissionRequired();
    }
    const offset = (input.page - 1) * input.limit;
    if (!Number.isSafeInteger(offset) || offset > TEACHER_MAX_OFFSET) {
      throw new BadRequestException({
        code: 'TEACHER_PAGE_OFFSET_OUT_OF_RANGE',
        message: `The requested page offset must not exceed ${TEACHER_MAX_OFFSET}.`,
      });
    }
    try {
      return await this.repository.listTeachers(input);
    } catch {
      throw this.teacherQueryUnavailable();
    }
  }

  async getTeacher(accountId: string, permissionCodes: string[]) {
    if (!permissionCodes.includes(TEACHER_READ_PERMISSION)) {
      throw this.permissionRequired();
    }
    try {
      const teacher = await this.repository.findTeacher(accountId);
      if (!teacher) throw this.teacherNotFound();
      return teacher;
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw this.teacherQueryUnavailable();
    }
  }

  async listTeacherActivities(
    accountId: string,
    input: TeacherActivityQueryDto,
    permissionCodes: string[],
  ) {
    if (!permissionCodes.includes(TEACHER_READ_PERMISSION)) {
      throw this.permissionRequired();
    }
    const offset = (input.page - 1) * input.limit;
    if (!Number.isSafeInteger(offset) || offset > TEACHER_MAX_OFFSET) {
      throw new BadRequestException({
        code: 'TEACHER_ACTIVITY_PAGE_OFFSET_OUT_OF_RANGE',
        message: `The requested activity page offset must not exceed ${TEACHER_MAX_OFFSET}.`,
      });
    }
    try {
      const teacher = await this.repository.findTeacher(accountId);
      if (!teacher) throw this.teacherNotFound();
      return await this.repository.listTeacherActivities({
        accountId,
        page: input.page,
        limit: input.limit,
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.logger.error('Teacher activity summary query failed.');
      throw new ServiceUnavailableException({
        code: 'TEACHER_ACTIVITY_QUERY_UNAVAILABLE',
        message: 'Teacher activity summaries are temporarily unavailable.',
      });
    }
  }

  async updateTeacher(
    accountId: string,
    input: UpdateTeacherDto,
    permissionCodes: string[],
  ) {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw this.permissionRequired();
    }
    if (
      input.name === undefined &&
      input.accountName === undefined &&
      input.email === undefined &&
      input.phone === undefined
    ) {
      throw new BadRequestException({
        code: 'TEACHER_UPDATE_EMPTY',
        message: 'Provide at least one teacher field to update.',
      });
    }

    try {
      const current = await this.repository.findTeacher(accountId);
      if (!current) throw this.teacherNotFound();
      const normalizedEmail = (input.email ?? current.email)
        .trim()
        .toLowerCase();
      const emailChanged = normalizedEmail !== current.email.toLowerCase();
      let emailVerificationTokenHash: string | undefined;
      let emailVerificationExpiresAt: Date | undefined;
      let emailVerificationMail: EncryptedMailPayload | undefined;
      if (emailChanged) {
        this.mail.assertEmailVerificationConfiguration();
        const token = this.security.createOneTimeCredential();
        emailVerificationTokenHash = this.security.hashOneTimeCredential(token);
        emailVerificationExpiresAt = new Date(
          Date.now() + EMAIL_VERIFICATION_VALIDITY_DAYS * 24 * 60 * 60 * 1000,
        );
        emailVerificationMail = this.mail.encryptPayload({
          recipient: normalizedEmail,
          verificationUrl: this.mail.buildEmailVerificationUrl(token),
        });
      }
      return await this.repository.updateTeacher({
        accountId,
        patch: input,
        email: normalizedEmail,
        emailVerificationTokenHash,
        emailVerificationExpiresAt,
        emailVerificationMail,
      });
    } catch (error) {
      if (error instanceof TeacherNotFoundError) throw this.teacherNotFound();
      if (error instanceof TeacherVersionConflictError) {
        throw new ConflictException({
          code: 'TEACHER_VERSION_CONFLICT',
          message: 'The teacher changed since it was read. Refresh and retry.',
        });
      }
      if (error instanceof TeacherEmailConflictError) {
        throw new ConflictException({
          code: 'EMAIL_ALREADY_EXISTS',
          message: 'An account with this email already exists.',
        });
      }
      if (error instanceof TeacherAccountNameConflictError) {
        throw new ConflictException({
          code: 'ACCOUNT_NAME_ALREADY_EXISTS',
          message: 'An account with this account name already exists.',
        });
      }
      if (error instanceof TeacherEmailCooldownError) {
        throw new HttpException(
          {
            code: 'EMAIL_VERIFICATION_COOLDOWN',
            message: 'An invitation or verification email was recently sent.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const conflict = uniqueViolationConstraint(error);
      if (
        conflict === 'uq_user_email_lower' ||
        conflict === 'user_account_email_key'
      ) {
        throw new ConflictException({
          code: 'EMAIL_ALREADY_EXISTS',
          message: 'An account with this email already exists.',
        });
      }
      if (
        conflict === 'uq_user_account_name' ||
        conflict === 'user_account_account_name_key'
      ) {
        throw new ConflictException({
          code: 'ACCOUNT_NAME_ALREADY_EXISTS',
          message: 'An account with this account name already exists.',
        });
      }
      if (error instanceof NotFoundException) throw error;
      this.logger.error('Teacher profile update failed.');
      throw this.serviceUnavailable();
    }
  }

  async resendTeacherInvitation(
    accountId: string,
    permissionCodes: string[],
  ): Promise<{ status: 'QUEUED'; inviteExpiresAt: string }> {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw this.permissionRequired();
    }
    this.mail.assertTeacherInvitationConfiguration();

    try {
      const teacher = await this.repository.findTeacher(accountId);
      if (!teacher) throw this.teacherNotFound();
      if (teacher.status !== 'INVITED') {
        throw new ConflictException({
          code: 'TEACHER_INVITATION_NOT_ALLOWED',
          message: 'Only invited teachers can receive a new invitation.',
        });
      }

      const token = this.security.createOneTimeCredential();
      const expiresAt = new Date(
        Date.now() + INVITATION_VALIDITY_DAYS * 24 * 60 * 60 * 1000,
      );
      await this.repository.resendTeacherInvitation({
        accountId,
        expectedEmail: teacher.email.trim().toLowerCase(),
        tokenHash: this.security.hashOneTimeCredential(token),
        expiresAt,
        mailPayload: this.mail.encryptPayload({
          recipient: teacher.email.trim().toLowerCase(),
          invitationUrl: this.buildInvitationUrl(token),
        }),
      });
      return { status: 'QUEUED', inviteExpiresAt: expiresAt.toISOString() };
    } catch (error) {
      if (error instanceof TeacherNotFoundError) throw this.teacherNotFound();
      if (error instanceof TeacherInvitationNotAllowedError) {
        throw new ConflictException({
          code: 'TEACHER_INVITATION_NOT_ALLOWED',
          message: 'Only invited teachers can receive a new invitation.',
        });
      }
      if (error instanceof TeacherVersionConflictError) {
        throw new ConflictException({
          code: 'TEACHER_CHANGED_RETRY',
          message: 'The teacher changed. Refresh and retry the request.',
        });
      }
      if (error instanceof TeacherEmailCooldownError) {
        throw new HttpException(
          {
            code: 'EMAIL_SEND_COOLDOWN',
            message: 'An invitation or verification email was recently sent.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (
        error instanceof ConflictException ||
        error instanceof NotFoundException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      this.logger.error('Teacher invitation resend failed.');
      throw this.serviceUnavailable();
    }
  }

  async activateInvitedTeacher(
    accountId: string,
    permissionCodes: string[],
  ): Promise<{ accountId: string; status: 'ACTIVE' }> {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw this.permissionRequired();
    }
    try {
      return await this.repository.activateInvitedTeacher(accountId);
    } catch (error) {
      if (error instanceof TeacherNotFoundError) throw this.teacherNotFound();
      if (error instanceof TeacherActivationError) {
        throw new ConflictException({
          code: error.code,
          message: error.message,
        });
      }
      this.logger.error('Teacher invited-account activation failed.');
      throw this.serviceUnavailable();
    }
  }

  async reactivateTeacher(
    accountId: string,
    permissionCodes: string[],
  ): Promise<{ accountId: string; status: 'ACTIVE' }> {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw this.permissionRequired();
    }
    try {
      return await this.repository.reactivateTeacher(accountId);
    } catch (error) {
      if (error instanceof TeacherNotFoundError) throw this.teacherNotFound();
      if (error instanceof TeacherReactivationError) {
        throw new ConflictException({
          code: error.code,
          message: error.message,
        });
      }
      this.logger.error('Teacher reactivation failed.');
      throw this.serviceUnavailable();
    }
  }

  async disableTeacher(
    accountId: string,
    permissionCodes: string[],
    actorUserId: string,
  ): Promise<{
    accountId: string;
    status: 'DISABLED';
    endedSessionIds: string[];
  }> {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw this.permissionRequired();
    }
    try {
      return await this.repository.disableTeacher({ accountId, actorUserId });
    } catch (error) {
      if (error instanceof TeacherNotFoundError) throw this.teacherNotFound();
      if (error instanceof TeacherDeactivationError) {
        throw new ConflictException({
          code: error.code,
          message: error.message,
        });
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034'
      ) {
        throw new ServiceUnavailableException({
          code: 'TEACHER_DEACTIVATION_RETRY_REQUIRED',
          message:
            'The teacher could not be disabled right now. Refresh and retry.',
        });
      }
      this.logger.error('Teacher deactivation failed.');
      throw this.serviceUnavailable();
    }
  }

  async executeTeacherBatch(
    input: TeacherBatchRequestDto,
    idempotencyKey: string,
    permissionCodes: string[],
    actorUserId: string,
  ): Promise<TeacherBatchResult> {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw this.permissionRequired();
    }
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: 'Idempotency-Key must contain 8–128 safe ASCII characters.',
      });
    }

    const invitationMaterials: Array<{
      accountId: string;
      tokenHash: string;
      expiresAt: Date;
      mailPayload: EncryptedMailPayload;
    }> = [];
    if (input.operation === 'RESEND_INVITATION') {
      try {
        this.mail.assertTeacherInvitationConfiguration();
        for (const item of input.items) {
          const teacher = await this.repository.findTeacher(item.accountId);
          if (!teacher) throw this.teacherNotFound();
          const token = this.security.createOneTimeCredential();
          const expiresAt = new Date(
            Date.now() + INVITATION_VALIDITY_DAYS * 24 * 60 * 60 * 1000,
          );
          invitationMaterials.push({
            accountId: item.accountId,
            tokenHash: this.security.hashOneTimeCredential(token),
            expiresAt,
            mailPayload: this.mail.encryptPayload({
              recipient: teacher.email.trim().toLowerCase(),
              invitationUrl: this.buildInvitationUrl(token),
            }),
          });
        }
      } catch (error) {
        if (
          error instanceof HttpException &&
          error.getStatus() === HttpStatus.SERVICE_UNAVAILABLE
        ) {
          this.logger.error(
            'Teacher batch operation failed: stage=invitation_preparation reason=dependency_unavailable.',
          );
        }
        throw error;
      }
    }

    try {
      return await this.repository.executeTeacherBatch({
        idempotencyKey,
        operation: input.operation,
        items: input.items,
        actorUserId,
        ...(invitationMaterials.length ? { invitationMaterials } : {}),
      });
    } catch (error) {
      if (error instanceof TeacherBatchOperationError) {
        throw new HttpException(
          { code: error.code, message: error.message },
          error.statusCode,
        );
      }
      this.logger.error('Teacher batch operation failed.');
      throw this.serviceUnavailable();
    }
  }

  async requestTeacherPasswordReset(
    accountId: string,
    permissionCodes: string[],
  ): Promise<{ message: string }> {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw this.permissionRequired();
    }
    try {
      const teacher = await this.repository.findTeacher(accountId);
      return await this.passwordReset.requestPasswordResetForManagedAccount(
        teacher?.email,
      );
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.error('Teacher password reset request failed.');
      throw this.serviceUnavailable();
    }
  }

  async createTeacher(
    input: CreateTeacherDto,
    permissionCodes: string[],
    assignedBy: string,
  ): Promise<CreatedTeacher> {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw new ForbiddenException({
        code: 'M03_PERMISSION_REQUIRED',
        message:
          'You are not allowed to perform this account-management operation.',
      });
    }
    try {
      this.mail.assertTeacherInvitationConfiguration();
    } catch (error) {
      this.logger.error(
        'Teacher account creation failed: invitation configuration; check EMAIL_OUTBOX_ENABLED, RESET_OUTBOX_ENCRYPTION_KEY, and TEACHER_INVITATION_URL.',
      );
      throw safeTeacherInvitationException(error);
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    const { passwordHash, invitationToken, expiresAt, mailPayload } =
      await this.prepareTeacherInvitation(normalizedEmail).catch(
        (error: unknown) => {
          this.logger.error(
            'Teacher account creation failed: invitation preparation.',
          );
          throw safeTeacherInvitationException(error);
        },
      );

    try {
      const account = await this.repository.createTeacher({
        email: normalizedEmail,
        name: input.name.trim(),
        accountName: input.accountName,
        phone: input.phone ?? null,
        passwordHash,
        assignedBy,
        invitationTokenHash:
          this.security.hashOneTimeCredential(invitationToken),
        invitationExpiresAt: expiresAt,
        mailPayload,
      });
      return {
        accountId: account.accountId,
        status: 'INVITED',
        name: account.name,
        accountName: account.accountName,
        email: account.email,
        roles: ['TEACHER'],
        inviteExpiresAt: account.inviteExpiresAt.toISOString(),
      };
    } catch (error) {
      // Raw SQL 經 driver adapter 的資料庫錯誤以 P2010 標記，真正的 Postgres
      // 錯誤碼與被違反的約束名稱在 meta.driverAdapterError.cause 中。
      const conflict = uniqueViolationConstraint(error);
      if (
        conflict === 'uq_user_email_lower' ||
        conflict === 'user_account_email_key'
      ) {
        throw new ConflictException({
          code: 'EMAIL_ALREADY_EXISTS',
          message: 'An account with this email already exists.',
        });
      }
      if (
        conflict === 'uq_user_account_name' ||
        conflict === 'user_account_account_name_key'
      ) {
        throw new ConflictException({
          code: 'ACCOUNT_NAME_ALREADY_EXISTS',
          message: 'An account with this account name already exists.',
        });
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034'
      ) {
        this.logger.warn(
          'Teacher account creation failed: persistence; transaction conflict (P2034).',
        );
        throw new ServiceUnavailableException({
          code: 'SERVICE_TEMPORARILY_UNAVAILABLE',
          message: 'The account could not be created right now. Retry.',
        });
      }
      this.logger.error(teacherPersistenceFailureMessage(error));
      throw this.serviceUnavailable();
    }
  }

  async replaceTeacherRoles(
    accountId: string,
    input: UpdateTeacherRolesDto,
    permissionCodes: string[],
    assignedBy: string,
  ): Promise<{ accountId: string; roleCodes: TeacherManageableRoleCode[] }> {
    if (!permissionCodes.includes(TEACHER_MANAGE_PERMISSION)) {
      throw new ForbiddenException({
        code: 'M03_PERMISSION_REQUIRED',
        message:
          'You are not allowed to perform this account-management operation.',
      });
    }

    try {
      return await this.repository.replaceTeacherRoles({
        accountId,
        roleCodes: input.roleCodes,
        assignedBy,
      });
    } catch (error) {
      if (error instanceof AccountRoleAssignmentError) {
        const response = { code: error.code, message: error.message };
        if (error.kind === 'not-found') throw new NotFoundException(response);
        if (error.kind === 'forbidden') throw new ForbiddenException(response);
        throw new ConflictException(response);
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034'
      ) {
        throw new ServiceUnavailableException({
          code: 'ROLE_ASSIGNMENT_RETRY_REQUIRED',
          message: 'Roles could not be updated right now. Retry the request.',
        });
      }
      this.logger.error('Teacher role assignment failed.');
      throw new ServiceUnavailableException({
        code: 'ROLE_ASSIGNMENT_UNAVAILABLE',
        message: 'Role assignment is temporarily unavailable.',
      });
    }
  }

  private permissionRequired(): ForbiddenException {
    return new ForbiddenException({
      code: 'M03_PERMISSION_REQUIRED',
      message:
        'You are not allowed to perform this account-management operation.',
    });
  }

  private teacherNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'TEACHER_NOT_FOUND',
      message: 'The requested teacher does not exist or is not accessible.',
    });
  }

  private teacherQueryUnavailable(): ServiceUnavailableException {
    this.logger.error('Teacher query failed.');
    return new ServiceUnavailableException({
      code: 'TEACHER_QUERY_UNAVAILABLE',
      message: 'Teacher information is temporarily unavailable.',
    });
  }

  private buildInvitationUrl(token: string): string {
    // Keep bearer credentials in the URL fragment and reject unsafe base URLs.
    return this.mail.buildTeacherInvitationUrl(token);
  }

  private async prepareTeacherInvitation(normalizedEmail: string) {
    const passwordHash = await this.getDummyPasswordHash();
    const invitationToken = this.security.createOneTimeCredential();
    const expiresAt = new Date(
      Date.now() + INVITATION_VALIDITY_DAYS * 24 * 60 * 60 * 1000,
    );
    const mailPayload = this.mail.encryptPayload({
      recipient: normalizedEmail,
      invitationUrl: this.buildInvitationUrl(invitationToken),
    });
    return { passwordHash, invitationToken, expiresAt, mailPayload };
  }

  private getDummyPasswordHash(): Promise<string> {
    // INVITED 帳號尚無密碼；欄位為 NOT NULL，先存無法對應任何已知密碼的雜湊。
    this.dummyPasswordHash ??= argon2.hash(
      randomBytes(32).toString('base64url'),
    );
    return this.dummyPasswordHash;
  }

  private serviceUnavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'SERVICE_TEMPORARILY_UNAVAILABLE',
      message: 'The account service is temporarily unavailable.',
    });
  }
}

function safeTeacherInvitationException(error: unknown): HttpException {
  if (error instanceof HttpException) return error;
  // Preserve Nest's default 500 response without having its filter log the raw exception.
  return new HttpException(
    {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    },
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}

function teacherPersistenceFailureMessage(error: unknown): string {
  const prefix = 'Teacher account creation failed: persistence;';
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    switch (error.code) {
      case 'P2010': {
        const code = postgresErrorCause(error)?.originalCode;
        if (code === '42P01') return `${prefix} table not found (P2010/42P01).`;
        if (code === '42703')
          return `${prefix} column not found (P2010/42703).`;
        if (code === '23503')
          return `${prefix} foreign key violation (P2010/23503).`;
        return `${prefix} raw database query failed (P2010).`;
      }
      case 'P2024':
        return `${prefix} connection pool timed out (P2024).`;
    }
  }
  return `${prefix} unexpected error; details suppressed.`;
}

// 從 P2010 driver-adapter 錯誤中取出被違反的 Postgres 約束名稱；非唯一性衝突回 undefined。
function uniqueViolationConstraint(error: unknown): string | undefined {
  if (!(
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2010'
  )) {
    return undefined;
  }
  const cause = postgresErrorCause(error);
  if (cause?.originalCode !== '23505') return undefined;
  const match = /constraint "([^"]+)"/.exec(cause.originalMessage ?? '');
  return match?.[1];
}

function postgresErrorCause(error: Prisma.PrismaClientKnownRequestError) {
  return (
    error.meta as
      | {
          driverAdapterError?: {
            cause?: { originalCode?: string; originalMessage?: string };
          };
        }
      | undefined
  )?.driverAdapterError?.cause;
}

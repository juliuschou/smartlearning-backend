import { Test } from '@nestjs/testing';
import { AuthSecurityService } from '../auth/auth-security.service';
import { PasswordResetService } from '../auth/password-reset.service';
import {
  EncryptedMailPayload,
  ResetMailService,
} from '../auth/reset-mail.service';
import { AccountsRepository } from './accounts.repository';
import { AccountsService } from './accounts.service';
import { UpdateTeacherRolesDto } from './update-teacher-roles.dto';
import { TeacherQueryDto } from './teacher-query.dto';

describe('AccountsService.createTeacher', () => {
  const adminId = 'admin-0000-0000-0000-000000000001';
  const baseInput = {
    name: '王小明',
    accountName: 'teacher.wang',
    email: 'Teacher.Wang@Example.test',
    phone: undefined,
  };
  const mailPayload: EncryptedMailPayload = {
    encryptedPayload: 'encrypted',
    encryptionNonce: 'nonce',
    encryptionTag: 'tag',
  };

  let repository: {
    createTeacher: jest.Mock;
    replaceTeacherRoles: jest.Mock;
    listTeachers: jest.Mock;
    findTeacher: jest.Mock;
    updateTeacher: jest.Mock;
    resendTeacherInvitation: jest.Mock;
    reactivateTeacher: jest.Mock;
  };
  let service: AccountsService;
  let passwordResetService: {
    requestPasswordResetForManagedAccount: jest.Mock;
  };

  beforeEach(async () => {
    repository = {
      listTeachers: jest.fn().mockResolvedValue({
        items: [],
        page: 1,
        limit: 20,
        totalItems: 0,
        totalPages: 0,
        hasNextPage: false,
      }),
      findTeacher: jest.fn().mockResolvedValue({
        accountId: 'account-1',
        status: 'ACTIVE',
        name: '王小明',
        accountName: 'teacher.wang',
        email: 'teacher.wang@example.test',
        emailVerified: true,
        roleCodes: ['TEACHER'],
        phone: null,
        updatedAt: '2026-11-28T12:34:56.123456Z',
      }),
      resendTeacherInvitation: jest.fn().mockResolvedValue(undefined),
      reactivateTeacher: jest.fn().mockResolvedValue({
        accountId: 'account-1',
        status: 'ACTIVE',
      }),
      updateTeacher: jest.fn().mockResolvedValue({
        accountId: 'account-1',
        status: 'ACTIVE',
        name: '王小明',
        accountName: 'teacher.wang',
        email: 'teacher.wang@example.test',
        emailVerified: true,
        roleCodes: ['TEACHER'],
        phone: null,
        updatedAt: '2026-11-28T12:34:57.123456Z',
      }),
      replaceTeacherRoles: jest.fn().mockResolvedValue({
        accountId: 'account-1',
        roleCodes: ['SYSTEM_ADMIN', 'TEACHER'],
      }),
      createTeacher: jest.fn().mockResolvedValue({
        accountId: 'account-1',
        email: 'teacher.wang@example.test',
        name: '王小明',
        accountName: 'teacher.wang',
        inviteExpiresAt: new Date('2026-11-30T00:00:00.000Z'),
      }),
    };
    passwordResetService = {
      requestPasswordResetForManagedAccount: jest.fn().mockResolvedValue({
        message:
          'If the account is eligible, password reset instructions will be sent.',
      }),
    };
    const module = await Test.createTestingModule({
      providers: [
        AccountsService,
        { provide: AccountsRepository, useValue: repository },
        {
          provide: AuthSecurityService,
          useValue: {
            createOneTimeCredential: () => 'token-value',
            hashOneTimeCredential: (value: string) => `hash(${value})`,
          },
        },
        {
          provide: ResetMailService,
          useValue: {
            assertQueueConfiguration: () => undefined,
            assertTeacherInvitationConfiguration: () => undefined,
            assertEmailVerificationConfiguration: () => undefined,
            buildTeacherInvitationUrl: (token: string) =>
              `https://app.example.test/invite#token=${token}`,
            buildEmailVerificationUrl: (token: string) =>
              `https://app.example.test/verify#${token}`,
            encryptPayload: () => mailPayload,
          },
        },
        {
          provide: PasswordResetService,
          useValue: passwordResetService,
        },
      ],
    }).compile();
    service = module.get(AccountsService);
  });

  it('lists teachers only for callers with M03_READ', async () => {
    const query: TeacherQueryDto = {
      page: 1,
      limit: 20,
      sortBy: 'createdAt',
      sortDirection: 'desc',
    };
    await expect(
      service.listTeachers(query, ['M03_READ']),
    ).resolves.toMatchObject({
      page: 1,
      items: [],
    });
    expect(repository.listTeachers).toHaveBeenCalledWith(query);
    await expect(
      service.listTeachers(query, ['M03_WRITE']),
    ).rejects.toMatchObject({
      response: { code: 'M03_PERMISSION_REQUIRED' },
    });
  });

  it('returns teacher detail only for callers with M03_READ', async () => {
    await expect(
      service.getTeacher('account-1', ['M03_READ']),
    ).resolves.toMatchObject({
      accountId: 'account-1',
      roleCodes: ['TEACHER'],
    });
    await expect(
      service.getTeacher('account-1', ['M03_WRITE']),
    ).rejects.toMatchObject({
      response: { code: 'M03_PERMISSION_REQUIRED' },
    });
  });

  it('queues verification when the management email changes', async () => {
    const result = await service.updateTeacher(
      'account-1',
      {
        expectedUpdatedAt: '2026-11-28T12:34:56.123456Z',
        email: ' New@Example.test ',
      },
      ['M03_WRITE'],
    );
    expect(result.accountId).toBe('account-1');
    expect(repository.updateTeacher).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'new@example.test',
        emailVerificationTokenHash: 'hash(token-value)',
        emailVerificationMail: mailPayload,
      }),
    );
  });

  it('rejects profile writes without M03_WRITE before repository access', async () => {
    await expect(
      service.updateTeacher(
        'account-1',
        {
          expectedUpdatedAt: '2026-11-28T12:34:56.123456Z',
          name: 'New Name',
        },
        ['M03_READ'],
      ),
    ).rejects.toMatchObject({ response: { code: 'M03_PERMISSION_REQUIRED' } });
    expect(repository.updateTeacher).not.toHaveBeenCalled();
  });

  it('rejects callers without the M03_WRITE permission', async () => {
    await expect(
      service.createTeacher(baseInput, ['M02_READ'], adminId),
    ).rejects.toMatchObject({ response: { code: 'M03_PERMISSION_REQUIRED' } });
    expect(repository.createTeacher).not.toHaveBeenCalled();
  });

  it('creates the teacher as INVITED with a TEACHER role and hides the token', async () => {
    const result = await service.createTeacher(
      baseInput,
      ['M03_WRITE'],
      adminId,
    );
    expect(result).toEqual({
      accountId: 'account-1',
      status: 'INVITED',
      name: '王小明',
      accountName: 'teacher.wang',
      email: 'teacher.wang@example.test',
      roles: ['TEACHER'],
      inviteExpiresAt: '2026-11-30T00:00:00.000Z',
    });
    expect(JSON.stringify(result)).not.toContain('token-value');
    expect(repository.createTeacher).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'teacher.wang@example.test',
        assignedBy: adminId,
        invitationTokenHash: 'hash(token-value)',
      }),
    );
  });

  it('resends an invitation only for an invited teacher and hides the token', async () => {
    repository.findTeacher.mockResolvedValue({
      accountId: 'account-1',
      status: 'INVITED',
      name: '王小明',
      accountName: 'teacher.wang',
      email: 'teacher.wang@example.test',
      emailVerified: false,
      roleCodes: ['TEACHER'],
      phone: null,
      updatedAt: '2026-11-28T12:34:56.123456Z',
    });

    const result = await service.resendTeacherInvitation('account-1', [
      'M03_WRITE',
    ]);

    expect(result.status).toBe('QUEUED');
    expect(JSON.stringify(result)).not.toContain('token-value');
    expect(repository.resendTeacherInvitation).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'account-1',
        expectedEmail: 'teacher.wang@example.test',
        tokenHash: 'hash(token-value)',
        mailPayload,
      }),
    );
  });

  it('does not resend invitations to active teachers', async () => {
    await expect(
      service.resendTeacherInvitation('account-1', ['M03_WRITE']),
    ).rejects.toMatchObject({
      response: { code: 'TEACHER_INVITATION_NOT_ALLOWED' },
    });
    expect(repository.resendTeacherInvitation).not.toHaveBeenCalled();
  });

  it('reactivates a teacher only for callers with M03_WRITE', async () => {
    await expect(
      service.reactivateTeacher('account-1', ['M03_WRITE']),
    ).resolves.toEqual({ accountId: 'account-1', status: 'ACTIVE' });
    expect(repository.reactivateTeacher).toHaveBeenCalledWith('account-1');

    await expect(
      service.reactivateTeacher('account-1', ['M03_READ']),
    ).rejects.toMatchObject({ response: { code: 'M03_PERMISSION_REQUIRED' } });
    expect(repository.reactivateTeacher).toHaveBeenCalledTimes(1);
  });

  it('requests teacher password resets without returning an account secret', async () => {
    const response = await service.requestTeacherPasswordReset('account-1', [
      'M03_WRITE',
    ]);

    expect(response.message).toBe(
      'If the account is eligible, password reset instructions will be sent.',
    );
    expect(repository.findTeacher).toHaveBeenCalledWith('account-1');
    expect(
      passwordResetService.requestPasswordResetForManagedAccount,
    ).toHaveBeenCalledWith('teacher.wang@example.test');
  });

  it('normalizes email, trims name, and passes the encrypted mail payload', async () => {
    await service.createTeacher(baseInput, ['M03_WRITE'], adminId);
    const call = repository.createTeacher.mock.calls[0][0] as {
      email: string;
      name: string;
      mailPayload: EncryptedMailPayload;
    };
    expect(call.email).toBe('teacher.wang@example.test');
    expect(call.name).toBe('王小明');
    expect(call.mailPayload).toBe(mailPayload);
  });

  it('replaces roles for an authorized caller and forwards the actor', async () => {
    const input: UpdateTeacherRolesDto = {
      roleCodes: ['TEACHER', 'SYSTEM_ADMIN'],
    };
    await expect(
      service.replaceTeacherRoles('account-1', input, ['M03_WRITE'], adminId),
    ).resolves.toEqual({
      accountId: 'account-1',
      roleCodes: ['SYSTEM_ADMIN', 'TEACHER'],
    });
    expect(repository.replaceTeacherRoles).toHaveBeenCalledWith({
      accountId: 'account-1',
      roleCodes: input.roleCodes,
      assignedBy: adminId,
    });
  });

  it('rejects role changes without M03_WRITE before reaching the repository', async () => {
    await expect(
      service.replaceTeacherRoles(
        'account-1',
        { roleCodes: ['TEACHER'] },
        ['M03_READ'],
        adminId,
      ),
    ).rejects.toMatchObject({ response: { code: 'M03_PERMISSION_REQUIRED' } });
    expect(repository.replaceTeacherRoles).not.toHaveBeenCalled();
  });
});

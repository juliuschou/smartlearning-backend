import { Test } from '@nestjs/testing';
import { AuthSessionGuard } from '../auth/auth-session.guard';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';

describe('AccountsController', () => {
  it('delegates list query with the authenticated permission snapshot', async () => {
    const listTeachers = jest.fn().mockResolvedValue({ items: [] });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [{ provide: AccountsService, useValue: { listTeachers } }],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);
    const query = { page: 1, limit: 20 };
    const request = {
      auth: { permissionSnapshot: { permissionCodes: ['M03_READ'] } },
    };

    await controller.listTeachers(query as never, request as never);
    expect(listTeachers).toHaveBeenCalledWith(query, ['M03_READ']);
  });

  it('delegates detail and profile updates with the requested account id', async () => {
    const getTeacher = jest.fn().mockResolvedValue({ accountId: 'a1' });
    const updateTeacher = jest.fn().mockResolvedValue({ accountId: 'a1' });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [
        {
          provide: AccountsService,
          useValue: { getTeacher, updateTeacher },
        },
      ],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);
    const request = {
      auth: {
        permissionSnapshot: { permissionCodes: ['M03_READ', 'M03_WRITE'] },
      },
    };
    const body = {
      expectedUpdatedAt: '2026-11-28T12:34:56.123456Z',
      name: '更新姓名',
    };

    await controller.getTeacher('account-id', request as never);
    await controller.updateTeacher(
      'account-id',
      body as never,
      request as never,
    );
    expect(getTeacher).toHaveBeenCalledWith('account-id', [
      'M03_READ',
      'M03_WRITE',
    ]);
    expect(updateTeacher).toHaveBeenCalledWith('account-id', body, [
      'M03_READ',
      'M03_WRITE',
    ]);
  });
  it('delegates to the service with the caller permission snapshot and account id', async () => {
    const createTeacher = jest.fn().mockResolvedValue({ accountId: 'a1' });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [{ provide: AccountsService, useValue: { createTeacher } }],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);

    const body = {
      name: '王小明',
      accountName: 'teacher.wang',
      email: 'teacher.wang@example.test',
    };
    const request = {
      auth: {
        sessionId: 's1',
        userAccountId: 'admin-1',
        permissionSnapshot: {
          roleIds: [],
          roleCodes: ['SYSTEM_ADMIN'],
          permissionCodes: ['M03_WRITE'],
        },
      },
    };
    await controller.createTeacher(body, request as never);
    expect(createTeacher).toHaveBeenCalledWith(body, ['M03_WRITE'], 'admin-1');
  });

  it('delegates batch operations with the idempotency key and authenticated actor', async () => {
    const executeTeacherBatch = jest
      .fn()
      .mockResolvedValue({ batchId: 'batch-id' });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [
        { provide: AccountsService, useValue: { executeTeacherBatch } },
      ],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);
    const body = { operation: 'DISABLE', items: [{ accountId: 'teacher-id' }] };
    const request = {
      auth: {
        userAccountId: 'admin-id',
        permissionSnapshot: { permissionCodes: ['M03_WRITE'] },
      },
    };

    await controller.executeTeacherBatch(
      body as never,
      'unique-key-123',
      request as never,
    );
    expect(executeTeacherBatch).toHaveBeenCalledWith(
      body,
      'unique-key-123',
      ['M03_WRITE'],
      'admin-id',
    );
  });

  it('delegates activity reads and teacher disable with authenticated scope', async () => {
    const listTeacherActivities = jest.fn().mockResolvedValue({ items: [] });
    const disableTeacher = jest.fn().mockResolvedValue({ status: 'DISABLED' });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [
        {
          provide: AccountsService,
          useValue: { listTeacherActivities, disableTeacher },
        },
      ],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);
    const query = { page: 1, limit: 20 };
    const request = {
      auth: {
        userAccountId: 'admin-id',
        permissionSnapshot: { permissionCodes: ['M03_READ', 'M03_WRITE'] },
      },
    };

    await controller.listTeacherActivities(
      'teacher-id',
      query as never,
      request as never,
    );
    await controller.disableTeacher('teacher-id', request as never);
    expect(listTeacherActivities).toHaveBeenCalledWith('teacher-id', query, [
      'M03_READ',
      'M03_WRITE',
    ]);
    expect(disableTeacher).toHaveBeenCalledWith(
      'teacher-id',
      ['M03_READ', 'M03_WRITE'],
      'admin-id',
    );
  });

  it('delegates invited-teacher activation with the caller permission snapshot', async () => {
    const activateInvitedTeacher = jest
      .fn()
      .mockResolvedValue({ status: 'ACTIVE' });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [
        { provide: AccountsService, useValue: { activateInvitedTeacher } },
      ],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);
    const request = {
      auth: {
        permissionSnapshot: { permissionCodes: ['M03_WRITE'] },
      },
    };
    await controller.activateInvitedTeacher('account-id', request as never);
    expect(activateInvitedTeacher).toHaveBeenCalledWith('account-id', [
      'M03_WRITE',
    ]);
  });

  it('delegates teacher reactivation with the caller permission snapshot', async () => {
    const reactivateTeacher = jest.fn().mockResolvedValue({ status: 'ACTIVE' });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [
        {
          provide: AccountsService,
          useValue: { reactivateTeacher },
        },
      ],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);
    const request = {
      auth: {
        permissionSnapshot: { permissionCodes: ['M03_WRITE'] },
      },
    };

    await controller.reactivateTeacher('account-id', request as never);
    expect(reactivateTeacher).toHaveBeenCalledWith('account-id', ['M03_WRITE']);
  });

  it('delegates invitation resend and password reset with M03_WRITE', async () => {
    const resendTeacherInvitation = jest
      .fn()
      .mockResolvedValue({ status: 'QUEUED' });
    const requestTeacherPasswordReset = jest.fn().mockResolvedValue({
      message:
        'If the account is eligible, password reset instructions will be sent.',
    });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [
        {
          provide: AccountsService,
          useValue: { resendTeacherInvitation, requestTeacherPasswordReset },
        },
      ],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);
    const request = {
      auth: {
        permissionSnapshot: { permissionCodes: ['M03_WRITE'] },
      },
    };

    await controller.resendTeacherInvitation('account-id', request as never);
    await controller.requestTeacherPasswordReset(
      'account-id',
      request as never,
    );

    expect(resendTeacherInvitation).toHaveBeenCalledWith('account-id', [
      'M03_WRITE',
    ]);
    expect(requestTeacherPasswordReset).toHaveBeenCalledWith('account-id', [
      'M03_WRITE',
    ]);
  });

  it('delegates role replacement with the authenticated actor and permission snapshot', async () => {
    const replaceTeacherRoles = jest
      .fn()
      .mockResolvedValue({ accountId: 'a1' });
    const module = await Test.createTestingModule({
      controllers: [AccountsController],
      providers: [
        {
          provide: AccountsService,
          useValue: { createTeacher: jest.fn(), replaceTeacherRoles },
        },
      ],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const controller = module.get(AccountsController);
    const body = { roleCodes: ['TEACHER'] };
    const request = {
      auth: {
        userAccountId: 'admin-1',
        permissionSnapshot: { permissionCodes: ['M03_WRITE'] },
      },
    };

    await controller.replaceTeacherRoles(
      'account-1',
      body as never,
      request as never,
    );
    expect(replaceTeacherRoles).toHaveBeenCalledWith(
      'account-1',
      body,
      ['M03_WRITE'],
      'admin-1',
    );
  });
});

import {
  AccountRoleAssignmentError,
  AccountsRepository,
  TeacherEmailCooldownError,
  TeacherInvitationNotAllowedError,
  TeacherNotFoundError,
} from './accounts.repository';

describe('AccountsRepository.replaceTeacherRoles', () => {
  const accountId = '123e4567-e89b-42d3-a456-426614174000';
  const adminId = '123e4567-e89b-42d3-a456-426614174001';
  let transaction: {
    $queryRaw: jest.Mock;
    role: { findMany: jest.Mock };
    user_role: {
      findMany: jest.Mock;
      deleteMany: jest.Mock;
      createMany: jest.Mock;
    };
  };
  let client: { $transaction: jest.Mock };
  let repository: AccountsRepository;

  beforeEach(() => {
    transaction = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([]) // shared advisory lock
        .mockResolvedValueOnce([{ id: accountId, status: 'ACTIVE' }]),
      role: { findMany: jest.fn() },
      user_role: {
        findMany: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    client = {
      $transaction: jest.fn(async (callback: (tx: unknown) => unknown) =>
        callback(transaction),
      ),
    };
    repository = new AccountsRepository({ client } as never);
  });

  it('adds the requested role and audits the authenticated actor', async () => {
    transaction.role.findMany.mockResolvedValue([
      { id: 'role-teacher', role_code: 'TEACHER', status: 'ENABLED' },
      { id: 'role-admin', role_code: 'SYSTEM_ADMIN', status: 'ENABLED' },
    ]);
    transaction.user_role.findMany.mockResolvedValue([
      {
        role_id: 'role-teacher',
        role: { role_code: 'TEACHER', status: 'ENABLED' },
      },
    ]);

    await expect(
      repository.replaceTeacherRoles({
        accountId,
        roleCodes: ['TEACHER', 'SYSTEM_ADMIN'],
        assignedBy: adminId,
      }),
    ).resolves.toEqual({ accountId, roleCodes: ['SYSTEM_ADMIN', 'TEACHER'] });

    expect(transaction.user_role.createMany).toHaveBeenCalledWith({
      data: [
        {
          user_account_id: accountId,
          role_id: 'role-admin',
          assigned_by: adminId,
        },
      ],
      skipDuplicates: true,
    });
    expect(transaction.$queryRaw).toHaveBeenNthCalledWith(1, expect.anything());
  });

  it('rejects a disabled role before modifying assignments', async () => {
    transaction.role.findMany.mockResolvedValue([
      { id: 'role-teacher', role_code: 'TEACHER', status: 'DISABLED' },
    ]);
    transaction.user_role.findMany.mockResolvedValue([]);

    await expect(
      repository.replaceTeacherRoles({
        accountId,
        roleCodes: ['TEACHER'],
        assignedBy: adminId,
      }),
    ).rejects.toMatchObject({
      code: 'ROLE_NOT_ENABLED',
      kind: 'conflict',
    });
    expect(transaction.user_role.deleteMany).not.toHaveBeenCalled();
    expect(transaction.user_role.createMany).not.toHaveBeenCalled();
  });

  it('rejects an empty role set for an active account without partial deletion', async () => {
    transaction.role.findMany.mockResolvedValue([]);
    transaction.user_role.findMany.mockResolvedValue([
      {
        role_id: 'role-teacher',
        role: { role_code: 'TEACHER', status: 'ENABLED' },
      },
    ]);

    await expect(
      repository.replaceTeacherRoles({
        accountId,
        roleCodes: [],
        assignedBy: adminId,
      }),
    ).rejects.toMatchObject({
      code: 'ACCOUNT_REQUIRES_EFFECTIVE_ROLE',
      kind: 'conflict',
    });
    expect(transaction.user_role.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects removal of the last effective SYSTEM_ADMIN', async () => {
    transaction.$queryRaw
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: accountId, status: 'ACTIVE' }])
      .mockResolvedValueOnce([{ count: 0n }]);
    transaction.role.findMany.mockResolvedValue([
      { id: 'role-teacher', role_code: 'TEACHER', status: 'ENABLED' },
    ]);
    transaction.user_role.findMany.mockResolvedValue([
      {
        role_id: 'role-admin',
        role: { role_code: 'SYSTEM_ADMIN', status: 'ENABLED' },
      },
    ]);

    await expect(
      repository.replaceTeacherRoles({
        accountId,
        roleCodes: ['TEACHER'],
        assignedBy: adminId,
      }),
    ).rejects.toMatchObject({
      code: 'LAST_EFFECTIVE_SYSTEM_ADMIN_REQUIRED',
      kind: 'conflict',
    });
    expect(transaction.user_role.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects self-promotion to SYSTEM_ADMIN before writes', async () => {
    transaction.role.findMany.mockResolvedValue([
      { id: 'role-admin', role_code: 'SYSTEM_ADMIN', status: 'ENABLED' },
    ]);
    transaction.user_role.findMany.mockResolvedValue([
      {
        role_id: 'role-teacher',
        role: { role_code: 'TEACHER', status: 'ENABLED' },
      },
    ]);

    await expect(
      repository.replaceTeacherRoles({
        accountId,
        roleCodes: ['SYSTEM_ADMIN'],
        assignedBy: accountId,
      }),
    ).rejects.toBeInstanceOf(AccountRoleAssignmentError);
    expect(transaction.user_role.deleteMany).not.toHaveBeenCalled();
  });
});

describe('AccountsRepository.resendTeacherInvitation', () => {
  const accountId = '123e4567-e89b-42d3-a456-426614174000';
  const input = {
    accountId,
    expectedEmail: 'teacher@example.test',
    tokenHash: 'hashed-invitation-token',
    expiresAt: new Date('2026-12-05T12:00:00.000Z'),
    mailPayload: {
      encryptedPayload: 'ciphertext',
      encryptionNonce: 'nonce',
      encryptionTag: 'tag',
    },
  };

  function createRepository(
    options: {
      status?: string;
      email?: string;
      recentSend?: boolean;
    } = {},
  ) {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([
        {
          email: options.email ?? input.expectedEmail,
          status: options.status ?? 'INVITED',
          isTeacher: true,
        },
      ])
      .mockResolvedValueOnce([{ found: options.recentSend ?? false }])
      .mockResolvedValueOnce([{ id: 'new-link-id' }]);
    const executeRaw = jest.fn().mockResolvedValue(1);
    const transaction = { $queryRaw: queryRaw, $executeRaw: executeRaw };
    const client = {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    };
    return {
      repository: new AccountsRepository({ client } as never),
      queryRaw,
      executeRaw,
    };
  }

  it('supersedes prior invitation links and queues the encrypted replacement atomically', async () => {
    const { repository, queryRaw, executeRaw } = createRepository();

    await expect(
      repository.resendTeacherInvitation(input),
    ).resolves.toBeUndefined();

    expect(queryRaw).toHaveBeenCalledTimes(3);
    expect(executeRaw).toHaveBeenCalledTimes(3);
    const insertedLink = queryRaw.mock.calls[2][0] as {
      sql?: string;
      text?: string;
      values?: unknown[];
    };
    expect(`${insertedLink.sql ?? ''} ${insertedLink.text ?? ''}`).toContain(
      "'INVITATION'::app.one_time_link_kind_e",
    );
    expect(insertedLink.values).toEqual(
      expect.arrayContaining([accountId, input.tokenHash, input.expiresAt]),
    );
  });

  it('does not create a new link during the shared 60-second mail cooldown', async () => {
    const { repository, executeRaw } = createRepository({ recentSend: true });

    await expect(
      repository.resendTeacherInvitation(input),
    ).rejects.toBeInstanceOf(TeacherEmailCooldownError);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('rejects resend for non-invited accounts without database writes', async () => {
    const { repository, executeRaw } = createRepository({ status: 'DISABLED' });

    await expect(
      repository.resendTeacherInvitation(input),
    ).rejects.toBeInstanceOf(TeacherInvitationNotAllowedError);
    expect(executeRaw).not.toHaveBeenCalled();
  });
});

describe('AccountsRepository.reactivateTeacher', () => {
  const accountId = '123e4567-e89b-42d3-a456-426614174000';

  function createRepository(account: {
    status: string;
    isTeacher: boolean;
    hasEffectiveRole: boolean;
  }) {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ locked: '' }])
      .mockResolvedValueOnce([account]);
    const executeRaw = jest.fn().mockResolvedValue(1);
    const transaction = { $queryRaw: queryRaw, $executeRaw: executeRaw };
    const client = {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    };
    return {
      repository: new AccountsRepository({ client } as never),
      queryRaw,
      executeRaw,
    };
  }

  it('reactivates a disabled teacher with an enabled role under the shared lock', async () => {
    const { repository, queryRaw, executeRaw } = createRepository({
      status: 'DISABLED',
      isTeacher: true,
      hasEffectiveRole: true,
    });

    await expect(repository.reactivateTeacher(accountId)).resolves.toEqual({
      accountId,
      status: 'ACTIVE',
    });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const update = executeRaw.mock.calls[0][0] as {
      sql?: string;
      text?: string;
      values?: unknown[];
    };
    expect(`${update.sql ?? ''} ${update.text ?? ''}`).toContain(
      "status = 'ACTIVE'",
    );
    expect(update.values).toContain(accountId);
    expect(`${update.sql ?? ''} ${update.text ?? ''}`).not.toContain(
      'login_session',
    );
  });

  it('rejects reactivation when the teacher has no enabled role', async () => {
    const { repository, executeRaw } = createRepository({
      status: 'DISABLED',
      isTeacher: true,
      hasEffectiveRole: false,
    });

    await expect(repository.reactivateTeacher(accountId)).rejects.toMatchObject(
      {
        code: 'TEACHER_EFFECTIVE_ROLE_REQUIRED',
      },
    );
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it.each(['ACTIVE', 'INVITED'])(
    'rejects reactivation from %s without changing account state',
    async (status) => {
      const { repository, executeRaw } = createRepository({
        status,
        isTeacher: true,
        hasEffectiveRole: true,
      });

      await expect(
        repository.reactivateTeacher(accountId),
      ).rejects.toMatchObject({ code: 'TEACHER_REACTIVATION_NOT_ALLOWED' });
      expect(executeRaw).not.toHaveBeenCalled();
    },
  );

  it('does not expose a non-teacher account through reactivation', async () => {
    const { repository, executeRaw } = createRepository({
      status: 'DISABLED',
      isTeacher: false,
      hasEffectiveRole: true,
    });

    await expect(
      repository.reactivateTeacher(accountId),
    ).rejects.toBeInstanceOf(TeacherNotFoundError);
    expect(executeRaw).not.toHaveBeenCalled();
  });
});

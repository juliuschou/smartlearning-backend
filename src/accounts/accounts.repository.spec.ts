import { Logger } from '@nestjs/common';
import {
  AccountRoleAssignmentError,
  TeacherBatchOperationError,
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
    repository = new AccountsRepository(
      { client } as never,
      {
        endHostedActivitiesInTransaction: jest
          .fn()
          .mockResolvedValue({ endedSessionIds: [] }),
        endHostedActivitiesForBatch: jest
          .fn()
          .mockResolvedValue({ endedSessionIds: [] }),
      } as never,
    );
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
      repository: new AccountsRepository(
        { client } as never,
        {
          endHostedActivitiesInTransaction: jest
            .fn()
            .mockResolvedValue({ endedSessionIds: [] }),
          endHostedActivitiesForBatch: jest
            .fn()
            .mockResolvedValue({ endedSessionIds: [] }),
        } as never,
      ),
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

describe('AccountsRepository.executeTeacherBatch idempotency', () => {
  const request = {
    idempotencyKey: 'batch-key-123',
    operation: 'DISABLE' as const,
    items: [{ accountId: '123e4567-e89b-42d3-a456-426614174000' }],
    actorUserId: '123e4567-e89b-42d3-a456-426614174001',
  };

  function repositoryWithExisting(
    payload: unknown,
    createdBy = request.actorUserId,
  ) {
    const response = {
      batchId: 'batch-id',
      operation: 'DISABLE',
      status: 'COMPLETED',
      itemCount: 1,
      items: [{ accountId: request.items[0].accountId, status: 'APPLIED' }],
    };
    const client = {
      $queryRaw: jest.fn().mockResolvedValueOnce([
        {
          id: 'batch-id',
          status: 'COMPLETED',
          createdBy,
          payload,
        },
      ]),
      $transaction: jest.fn(),
    };
    const activityLifecycle = {
      endHostedActivitiesInTransaction: jest.fn(),
      endHostedActivitiesForBatch: jest.fn(),
    };
    return {
      repository: new AccountsRepository(
        { client } as never,
        activityLifecycle as never,
      ),
      client,
      activityLifecycle,
      response,
    };
  }

  it('logs a fresh transaction failure without exposing the original error', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const client = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'batch-id' }]),
      $transaction: jest
        .fn()
        .mockRejectedValue(new Error('fake-secret-do-not-log')),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const repository = new AccountsRepository(
      { client } as never,
      {
        endHostedActivitiesForBatch: jest.fn(),
      } as never,
    );
    try {
      await expect(
        repository.executeTeacherBatch(request),
      ).rejects.toMatchObject({
        statusCode: 503,
        code: 'TEACHER_BATCH_UNAVAILABLE',
        message: 'The batch operation could not be completed. Retry later.',
      });
      expect(log.mock.calls).toEqual([
        [
          'Teacher batch operation failed: stage=transaction code=TEACHER_BATCH_UNAVAILABLE reason=batch_execution_failed.',
        ],
      ]);
      expect(client.$executeRaw).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it('casts the batch id in the DISABLE audit event JSON to avoid PostgreSQL type inference failure', async () => {
    const batchId = '123e4567-e89b-42d3-a456-426614174002';
    const canonicalRequest = JSON.stringify({
      operation: 'DISABLE',
      items: request.items,
    });
    const client = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: batchId }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    const transaction = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ locked: '' }])
        .mockResolvedValueOnce([
          {
            id: batchId,
            status: 'SUBMITTED',
            createdBy: request.actorUserId,
            payload: { request: canonicalRequest },
          },
        ])
        .mockResolvedValueOnce([
          {
            id: request.items[0].accountId,
            status: 'ACTIVE',
          },
        ])
        .mockResolvedValueOnce([
          {
            accountId: request.items[0].accountId,
            roleId: 'role-teacher',
            roleCode: 'TEACHER',
            roleStatus: 'ENABLED',
          },
        ])
        .mockResolvedValueOnce([{ count: 1n }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    client.$transaction = jest.fn((run: (tx: typeof transaction) => unknown) =>
      run(transaction),
    );
    const activityLifecycle = { endHostedActivitiesForBatch: jest.fn() };
    const repository = new AccountsRepository(
      { client } as never,
      activityLifecycle as never,
    );

    await expect(
      repository.executeTeacherBatch(request),
    ).resolves.toMatchObject({
      batchId,
      operation: 'DISABLE',
      status: 'COMPLETED',
      itemCount: 1,
    });

    const auditInsert = transaction.$executeRaw.mock.calls
      .map(
        ([query]) =>
          query as { sql?: string; text?: string; values?: unknown[] },
      )
      .find((query) =>
        `${query.sql ?? ''} ${query.text ?? ''}`.includes(
          'INSERT INTO app.activity_event_log',
        ),
      );
    expect(auditInsert).toBeDefined();
    const auditSql = `${auditInsert?.sql ?? ''} ${auditInsert?.text ?? ''}`;
    expect(auditSql).toMatch(
      /jsonb_build_object\('batchId',\s*(?:\?|\$\d+)::uuid,\s*'operation',\s*(?:\?|\$\d+)::text,\s*'itemCount',\s*(?:\?|\$\d+)::integer\)/,
    );
    expect(auditInsert?.values).toContain(batchId);
  });

  it('does not log a business rejection or a stored 503 replay under lock', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const canonical = JSON.stringify({
      operation: 'DISABLE',
      items: request.items,
    });
    const { repository, client } = repositoryWithExisting({
      request: canonical,
    });
    const failure = {
      status: 503,
      code: 'TEACHER_BATCH_UNAVAILABLE',
      message: 'Stored failure.',
    };
    const transaction = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'batch-id',
            status: 'FAILED',
            createdBy: request.actorUserId,
            payload: { request: canonical, failure },
          },
        ]),
    };
    const executeRaw = jest.fn().mockResolvedValue(0);
    Object.assign(client, { $executeRaw: executeRaw });
    client.$transaction.mockImplementationOnce((run) => run(transaction));
    try {
      await expect(
        repository.executeTeacherBatch(request),
      ).rejects.toMatchObject({
        statusCode: failure.status,
        code: failure.code,
        message: failure.message,
      });
      client.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'batch-id' }]);
      client.$transaction.mockRejectedValueOnce(
        new TeacherBatchOperationError(
          'TEACHER_BATCH_STATE_CONFLICT',
          'Only active teachers can be disabled.',
          409,
        ),
      );
      await expect(
        repository.executeTeacherBatch(request),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('replays the stored response for the same actor and canonical request', async () => {
    const canonical = JSON.stringify({
      operation: 'DISABLE',
      items: request.items,
    });
    const { repository, client, activityLifecycle, response } =
      repositoryWithExisting({
        request: canonical,
        response: {
          batchId: 'batch-id',
          operation: 'DISABLE',
          status: 'COMPLETED',
          itemCount: 1,
          items: [{ accountId: request.items[0].accountId, status: 'APPLIED' }],
        },
      });
    await expect(repository.executeTeacherBatch(request)).resolves.toEqual(
      response,
    );
    expect(client.$queryRaw).toHaveBeenCalledTimes(1);
    expect(
      activityLifecycle.endHostedActivitiesForBatch,
    ).not.toHaveBeenCalled();
  });

  it('rejects a reused key with different content or a different actor', async () => {
    const canonical = JSON.stringify({
      operation: 'DISABLE',
      items: request.items,
    });
    const mismatch = repositoryWithExisting({
      request: canonical,
      response: {},
    });
    await expect(
      mismatch.repository.executeTeacherBatch({
        ...request,
        operation: 'ENABLE',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH' });
    const otherActor = repositoryWithExisting(
      { request: canonical, response: {} },
      'another-admin',
    );
    await expect(
      otherActor.repository.executeTeacherBatch(request),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_ACTOR_MISMATCH' });
  });
});

describe('AccountsRepository.listTeacherActivities', () => {
  it('returns only aggregate projections and excludes individual answer/score tables', async () => {
    const item = {
      activityId: 'session-1',
      title: 'Activity',
      activityDate: '2026-11-28',
      status: 'ENDED',
      joinedCount: 4,
      summary: {
        overallCorrectRate: 0.75,
        overallCompletionRate: 1,
        textFeedbackCount: 0,
      },
      questions: [
        {
          questionId: 'question-1',
          questionNumber: 1,
          questionType: 'SINGLE_CHOICE',
          eligibleCount: 4,
          answeredCount: 3,
          correctRate: 0.75,
          answerDistribution: [{ option: 'A', count: 2 }],
        },
      ],
      leaderboardSummary: { published: true, entryCount: 4 },
    };
    const transaction = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ total: 1n }])
        .mockResolvedValueOnce([item]),
    };
    const client = {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    };
    const repository = new AccountsRepository(
      { client } as never,
      {
        endHostedActivitiesInTransaction: jest.fn(),
        endHostedActivitiesForBatch: jest.fn(),
      } as never,
    );

    await expect(
      repository.listTeacherActivities({
        accountId: 'teacher-1',
        page: 1,
        limit: 20,
      }),
    ).resolves.toMatchObject({
      items: [item],
      totalItems: 1,
      hasNextPage: false,
    });
    const reportSql = transaction.$queryRaw.mock.calls[1][0] as {
      sql?: string;
      text?: string;
    };
    const text = `${reportSql.sql ?? ''} ${reportSql.text ?? ''}`;
    expect(text).toContain('app.answer_distribution');
    expect(text).toContain('app.participant');
    expect(text).not.toContain('app.response');
    expect(text).not.toContain('app.personal_score');
    expect(text).not.toContain('target_participant_id');
  });
});

describe('AccountsRepository.disableTeacher', () => {
  const accountId = '123e4567-e89b-42d3-a456-426614174000';
  const actorId = '123e4567-e89b-42d3-a456-426614174001';

  function createRepository(
    options: { isAdmin?: boolean; remainingAdmins?: bigint } = {},
  ) {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          status: 'ACTIVE',
          isTeacher: true,
          isEffectiveAdmin: options.isAdmin ?? false,
        },
      ]);
    if (options.isAdmin) {
      queryRaw.mockResolvedValueOnce([
        { count: options.remainingAdmins ?? 1n },
      ]);
    }
    const executeRaw = jest.fn().mockResolvedValue(1);
    const transaction = { $queryRaw: queryRaw, $executeRaw: executeRaw };
    const client = {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    };
    const activityLifecycle = {
      endHostedActivitiesInTransaction: jest
        .fn()
        .mockResolvedValue({ endedSessionIds: ['session-1'] }),
      endHostedActivitiesForBatch: jest.fn(),
    };
    return {
      repository: new AccountsRepository(
        { client } as never,
        activityLifecycle as never,
      ),
      queryRaw,
      executeRaw,
      activityLifecycle,
    };
  }

  it('ends hosted activities, revokes credentials, and disables the account atomically', async () => {
    const { repository, executeRaw, activityLifecycle } = createRepository();
    await expect(
      repository.disableTeacher({ accountId, actorUserId: actorId }),
    ).resolves.toEqual({
      accountId,
      status: 'DISABLED',
      endedSessionIds: ['session-1'],
    });
    expect(
      activityLifecycle.endHostedActivitiesInTransaction,
    ).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ hostUserId: accountId, actorUserId: actorId }),
    );
    const statements = executeRaw.mock.calls.map(([query]) => {
      const sql = query as { sql?: string; text?: string };
      return `${sql.sql ?? ''} ${sql.text ?? ''}`;
    });
    expect(
      statements.some((sql) => sql.includes('UPDATE app.login_session')),
    ).toBe(true);
    expect(
      statements.some((sql) => sql.includes('UPDATE app.one_time_link')),
    ).toBe(true);
    expect(statements.some((sql) => sql.includes("status = 'DISABLED'"))).toBe(
      true,
    );
  });

  it('protects the final effective system administrator before lifecycle changes', async () => {
    const { repository, executeRaw, activityLifecycle } = createRepository({
      isAdmin: true,
      remainingAdmins: 0n,
    });
    await expect(
      repository.disableTeacher({ accountId, actorUserId: actorId }),
    ).rejects.toMatchObject({
      code: 'LAST_EFFECTIVE_SYSTEM_ADMIN_REQUIRED',
    });
    expect(
      activityLifecycle.endHostedActivitiesInTransaction,
    ).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('does not mutate account/session state if M07 activity termination fails', async () => {
    const { repository, executeRaw, activityLifecycle } = createRepository();
    activityLifecycle.endHostedActivitiesInTransaction.mockRejectedValue(
      new Error('activity end failed'),
    );
    await expect(
      repository.disableTeacher({ accountId, actorUserId: actorId }),
    ).rejects.toThrow('activity end failed');
    expect(executeRaw).not.toHaveBeenCalled();
  });
});

describe('AccountsRepository.activateInvitedTeacher', () => {
  const accountId = '123e4567-e89b-42d3-a456-426614174000';

  function createRepository(
    account: { status: string; isTeacher: boolean; hasEffectiveRole: boolean },
    updated = 1,
  ) {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ locked: '' }])
      .mockResolvedValueOnce([account]);
    const executeRaw = jest.fn().mockResolvedValue(updated);
    const transaction = { $queryRaw: queryRaw, $executeRaw: executeRaw };
    const client = {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    };
    return {
      repository: new AccountsRepository({ client } as never, {} as never),
      queryRaw,
      executeRaw,
    };
  }

  it('activates an invited teacher and marks the email as verified', async () => {
    const { repository, queryRaw, executeRaw } = createRepository({
      status: 'INVITED',
      isTeacher: true,
      hasEffectiveRole: true,
    });
    await expect(repository.activateInvitedTeacher(accountId)).resolves.toEqual(
      {
        accountId,
        status: 'ACTIVE',
      },
    );
    expect(queryRaw).toHaveBeenCalledTimes(2);
    const update = executeRaw.mock.calls[0][0] as {
      sql?: string;
      text?: string;
      values?: unknown[];
    };
    const sql = `${update.sql ?? ''} ${update.text ?? ''}`;
    expect(sql).toContain("status = 'ACTIVE'");
    expect(sql).toContain("status = 'INVITED'");
    expect(sql).toContain('email_verified = TRUE');
    expect(sql).not.toContain('login_session');
    expect(update.values).toContain(accountId);
  });

  it('requires an enabled role and current INVITED status', async () => {
    for (const account of [
      { status: 'INVITED', isTeacher: true, hasEffectiveRole: false },
      { status: 'ACTIVE', isTeacher: true, hasEffectiveRole: true },
      { status: 'DISABLED', isTeacher: true, hasEffectiveRole: true },
    ]) {
      const { repository, executeRaw } = createRepository(account);
      await expect(
        repository.activateInvitedTeacher(accountId),
      ).rejects.toMatchObject({
        code: account.hasEffectiveRole
          ? 'TEACHER_ACTIVATION_NOT_ALLOWED'
          : 'TEACHER_EFFECTIVE_ROLE_REQUIRED',
      });
      expect(executeRaw).not.toHaveBeenCalled();
    }
  });

  it('rejects a non-teacher and detects a concurrent status change', async () => {
    const notTeacher = createRepository({
      status: 'INVITED',
      isTeacher: false,
      hasEffectiveRole: true,
    });
    await expect(
      notTeacher.repository.activateInvitedTeacher(accountId),
    ).rejects.toBeInstanceOf(TeacherNotFoundError);
    const conflict = createRepository(
      { status: 'INVITED', isTeacher: true, hasEffectiveRole: true },
      0,
    );
    await expect(
      conflict.repository.activateInvitedTeacher(accountId),
    ).rejects.toMatchObject({
      code: 'TEACHER_STATUS_TRANSITION_CONFLICT',
    });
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
      repository: new AccountsRepository(
        { client } as never,
        {
          endHostedActivitiesInTransaction: jest
            .fn()
            .mockResolvedValue({ endedSessionIds: [] }),
          endHostedActivitiesForBatch: jest
            .fn()
            .mockResolvedValue({ endedSessionIds: [] }),
        } as never,
      ),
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
    expect(`${update.sql ?? ''} ${update.text ?? ''}`).toContain(
      'email_verified = TRUE',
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

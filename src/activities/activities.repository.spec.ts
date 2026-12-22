import { createHash } from 'node:crypto';
import { ActivitiesRepository } from './activities.repository';
import {
  ActivityIdempotencyConflictError,
  ActivityStateConflictError,
  ActivityValidationError,
} from './activity.errors';
import { GroupingMode, LeaderboardMode } from './activity.dto';

describe('ActivitiesRepository', () => {
  const hostId = '00000000-0000-4000-8000-000000000001';
  const activityId = '00000000-0000-4000-8000-000000000002';
  let repository: ActivitiesRepository;
  let transaction: {
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
  };
  let client: { $transaction: jest.Mock };

  beforeEach(() => {
    transaction = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    client = {
      $transaction: jest.fn(
        async (callback: (tx: typeof transaction) => unknown) =>
          callback(transaction),
      ),
    };
    repository = new ActivitiesRepository({ client } as never);
  });

  it('does not end an activity before it has started', async () => {
    transaction.$queryRaw.mockResolvedValueOnce([
      {
        id: activityId,
        status: 'NOT_STARTED',
        grouping_mode: GroupingMode.INDIVIDUAL,
        leaderboard_mode: LeaderboardMode.NONE,
        grouping_locked: false,
        mode_locked: false,
        first_scoring_opened: false,
        scoring_enabled: false,
      },
    ]);

    await expect(repository.end(hostId, activityId)).rejects.toBeInstanceOf(
      ActivityStateConflictError,
    );
    expect(transaction.$executeRaw).not.toHaveBeenCalled();
  });

  it('returns an ended activity idempotently without repeating lifecycle writes', async () => {
    transaction.$queryRaw
      .mockResolvedValueOnce([
        {
          id: activityId,
          status: 'ENDED',
          grouping_mode: GroupingMode.INDIVIDUAL,
          leaderboard_mode: LeaderboardMode.NONE,
          grouping_locked: false,
          mode_locked: false,
          first_scoring_opened: false,
          scoring_enabled: false,
        },
      ])
      .mockResolvedValueOnce([
        {
          activityId,
          title: 'History',
          activityDate: null,
          organizer: null,
          status: 'ENDED',
          groupingMode: GroupingMode.INDIVIDUAL,
          leaderboardMode: LeaderboardMode.NONE,
          scoringEnabled: false,
          anonymousMode: null,
          nicknameEnabled: null,
          modeLocked: false,
          groupingLocked: false,
          questionCount: 0,
          teamCount: 0,
          teamNames: [],
          createdAt: '2026-12-15T00:00:00.000000Z',
        },
      ]);

    await expect(repository.end(hostId, activityId)).resolves.toMatchObject({
      activityId,
      status: 'ENDED',
    });
    expect(transaction.$executeRaw).not.toHaveBeenCalled();
  });

  it('returns the original activity for an identical create retry', async () => {
    const input = { title: 'Retry-safe activity' };
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          title: input.title,
          activityDate: null,
          organizer: null,
          activityTimeZone: 'Asia/Taipei',
          questionSetId: null,
        }),
      )
      .digest('hex');
    transaction.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: '00000000-0000-4000-8000-000000000003',
          actorUserId: hostId,
          activityId,
          kind: 'SESSION_CREATED',
          detail: { requestHash },
        },
      ])
      .mockResolvedValueOnce([{ activityId, title: input.title }]);

    await expect(
      repository.create(hostId, input, 'retry-key'),
    ).resolves.toMatchObject({
      activityId,
      title: input.title,
    });
    expect(transaction.$executeRaw).not.toHaveBeenCalled();
  });

  it('rejects a create retry when the idempotency key has different content', async () => {
    transaction.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: '00000000-0000-4000-8000-000000000003',
        actorUserId: hostId,
        activityId,
        kind: 'SESSION_CREATED',
        detail: { requestHash: 'different-request-hash' },
      },
    ]);

    await expect(
      repository.create(hostId, { title: 'Different activity' }, 'retry-key'),
    ).rejects.toBeInstanceOf(ActivityIdempotencyConflictError);
    expect(transaction.$executeRaw).not.toHaveBeenCalled();
  });

  it('returns the original join credentials for an identical retry', async () => {
    transaction.$queryRaw
      .mockResolvedValueOnce([
        {
          id: activityId,
          status: 'ENDED',
          grouping_mode: GroupingMode.INDIVIDUAL,
          leaderboard_mode: LeaderboardMode.NONE,
          grouping_locked: false,
          mode_locked: false,
          first_scoring_opened: false,
          scoring_enabled: false,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          sessionId: activityId,
          actorUserId: hostId,
          kind: 'JOIN_INFO_ISSUED',
          detail: { generation: 3 },
        },
      ])
      .mockResolvedValueOnce([
        {
          gamePin: '000042',
          joinUrlToken: 'original-token',
          generation: 3,
        },
      ]);

    await expect(
      repository.manageJoinInformation(
        hostId,
        activityId,
        false,
        'https://app.example/',
        'join-key',
      ),
    ).resolves.toEqual({
      gamePin: '000042',
      qrCodePayload: 'https://app.example/join/original-token',
      joinUrl: 'https://app.example/join/original-token',
      generation: 3,
    });
    expect(transaction.$executeRaw).not.toHaveBeenCalled();
  });

  it('checks the persisted settlement enum before rebuilding groups', async () => {
    transaction.$queryRaw
      .mockResolvedValueOnce([
        {
          id: activityId,
          status: 'IN_PROGRESS',
          grouping_mode: GroupingMode.TEAM,
          leaderboard_mode: LeaderboardMode.TEAM,
          grouping_locked: true,
          mode_locked: true,
          first_scoring_opened: false,
          scoring_enabled: true,
        },
      ])
      .mockResolvedValueOnce([{ exists: true }]);

    await expect(
      repository.unlockAndRebuild(hostId, activityId, {
        groupingMode: GroupingMode.TEAM,
        leaderboardMode: LeaderboardMode.TEAM,
        teamNames: ['Green', 'Gold'],
      }),
    ).rejects.toBeInstanceOf(ActivityStateConflictError);
    const settlementQuery = transaction.$queryRaw.mock.calls[1][0] as {
      sql: string;
    };
    expect(settlementQuery.sql).toContain(
      "'COMPLETED'::app.settlement_status_e",
    );
    expect(transaction.$executeRaw).not.toHaveBeenCalled();
  });

  it('archives old team memberships and teams during grouping rebuild', async () => {
    transaction.$queryRaw
      .mockResolvedValueOnce([
        {
          id: activityId,
          status: 'IN_PROGRESS',
          grouping_mode: GroupingMode.TEAM,
          leaderboard_mode: LeaderboardMode.TEAM,
          grouping_locked: true,
          mode_locked: true,
          first_scoring_opened: false,
          scoring_enabled: true,
        },
      ])
      .mockResolvedValueOnce([{ exists: false }])
      .mockResolvedValueOnce([{ names: ['Blue', 'Red'] }])
      .mockResolvedValueOnce([
        {
          activityId,
          title: 'Activity',
          activityDate: null,
          organizer: null,
          status: 'IN_PROGRESS',
          groupingMode: GroupingMode.TEAM,
          leaderboardMode: LeaderboardMode.TEAM,
          scoringEnabled: true,
          anonymousMode: null,
          nicknameEnabled: null,
          modeLocked: true,
          groupingLocked: true,
          questionCount: 0,
          teamCount: 2,
          teamNames: ['Green', 'Yellow'],
          createdAt: '2026-12-15T00:00:00.000000Z',
        },
      ]);

    await repository.unlockAndRebuild(hostId, activityId, {
      groupingMode: GroupingMode.TEAM,
      leaderboardMode: LeaderboardMode.TEAM,
      teamNames: ['Green', 'Yellow'],
    });

    const statements = transaction.$executeRaw.mock.calls.map(
      ([query]: [{ sql: string }]) => query.sql,
    );
    expect(
      statements.some((sql) =>
        sql.includes('UPDATE app.team_membership SET is_active = FALSE'),
      ),
    ).toBe(true);
    expect(
      statements.some((sql) =>
        sql.includes('UPDATE app.session_team SET is_active = FALSE'),
      ),
    ).toBe(true);
    expect(
      statements.some((sql) => sql.includes('DELETE FROM app.session_team')),
    ).toBe(false);
  });

  describe('updateSettings team parameters', () => {
    const teamActivity = {
      id: activityId,
      status: 'NOT_STARTED',
      grouping_mode: GroupingMode.TEAM,
      leaderboard_mode: LeaderboardMode.NONE,
      grouping_locked: false,
      mode_locked: false,
      first_scoring_opened: false,
      scoring_enabled: false,
    };
    const detailRow = {
      activityId,
      title: 'Activity',
      activityDate: null,
      organizer: null,
      status: 'NOT_STARTED',
      groupingMode: GroupingMode.TEAM,
      leaderboardMode: LeaderboardMode.TEAM,
      scoringEnabled: false,
      anonymousMode: null,
      nicknameEnabled: null,
      modeLocked: false,
      groupingLocked: false,
      questionCount: 0,
      teamCount: 2,
      teamNames: ['Blue', 'Red'],
      createdAt: '2026-12-15T00:00:00.000000Z',
    };

    it('updates leaderboard mode on a TEAM activity without requiring teamCount or teamNames', async () => {
      transaction.$queryRaw
        .mockResolvedValueOnce([teamActivity])
        .mockResolvedValueOnce([detailRow]);

      await expect(
        repository.updateSettings(hostId, activityId, {
          leaderboardMode: LeaderboardMode.TEAM,
        }),
      ).resolves.toMatchObject({ teamNames: ['Blue', 'Red'] });

      const statements = transaction.$executeRaw.mock.calls.map(
        ([query]: [{ sql: string }]) => query.sql,
      );
      expect(
        statements.some((sql) => sql.includes('DELETE FROM app.session_team')),
      ).toBe(false);
      expect(
        statements.some((sql) => sql.includes('INSERT INTO app.session_team')),
      ).toBe(false);
    });

    it('rejects teamCount without teamNames because teamNames is the source of truth', async () => {
      transaction.$queryRaw.mockResolvedValueOnce([teamActivity]);

      await expect(
        repository.updateSettings(hostId, activityId, { teamCount: 2 }),
      ).rejects.toBeInstanceOf(ActivityValidationError);
      expect(transaction.$executeRaw).not.toHaveBeenCalled();
    });

    it('rejects TEAM grouping with fewer than two team names', async () => {
      transaction.$queryRaw.mockResolvedValueOnce([teamActivity]);

      await expect(
        repository.updateSettings(hostId, activityId, {
          teamNames: ['Only'],
        }),
      ).rejects.toBeInstanceOf(ActivityValidationError);
      expect(transaction.$executeRaw).not.toHaveBeenCalled();
    });

    it('requires team names when switching an INDIVIDUAL activity to TEAM', async () => {
      transaction.$queryRaw.mockResolvedValueOnce([
        {
          ...teamActivity,
          grouping_mode: GroupingMode.INDIVIDUAL,
          leaderboard_mode: LeaderboardMode.NONE,
        },
      ]);

      await expect(
        repository.updateSettings(hostId, activityId, {
          groupingMode: GroupingMode.TEAM,
          leaderboardMode: LeaderboardMode.TEAM,
        }),
      ).rejects.toBeInstanceOf(ActivityValidationError);
      expect(transaction.$executeRaw).not.toHaveBeenCalled();
    });

    it('rewrites team names when a valid TEAM set is provided', async () => {
      transaction.$queryRaw
        .mockResolvedValueOnce([teamActivity])
        .mockResolvedValueOnce([{ names: ['Blue', 'Red'] }])
        .mockResolvedValueOnce([detailRow]);

      await repository.updateSettings(hostId, activityId, {
        teamNames: ['Green', 'Gold'],
      });

      const statements = transaction.$executeRaw.mock.calls.map(
        ([query]: [{ sql: string }]) => query.sql,
      );
      expect(
        statements.some((sql) => sql.includes('DELETE FROM app.session_team')),
      ).toBe(true);
      expect(
        statements.filter((sql) => sql.includes('INSERT INTO app.session_team'))
          .length,
      ).toBe(2);
    });
  });
});

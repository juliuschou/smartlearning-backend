import { TeacherActivityLifecycleRepository } from './teacher-activity-lifecycle.repository';

function sqlText(value: unknown): string {
  const query = value as { sql?: string; text?: string };
  return `${query.sql ?? ''} ${query.text ?? ''}`;
}

describe('TeacherActivityLifecycleRepository', () => {
  const teacherId = '123e4567-e89b-42d3-a456-426614174000';
  const actorId = '123e4567-e89b-42d3-a456-426614174001';
  const sessionId = '123e4567-e89b-42d3-a456-426614174002';

  it('ends hosted in-progress activities and revokes join/control credentials in the caller transaction', async () => {
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: sessionId }])
        .mockResolvedValueOnce([{ status: 'IN_PROGRESS' }])
        .mockResolvedValueOnce([{ id: 'lease-1' }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const repository = new TeacherActivityLifecycleRepository({
      client: { $queryRaw: jest.fn(), $transaction: jest.fn() },
    } as never);

    await expect(
      repository.endHostedActivitiesInTransaction(tx as never, {
        hostUserId: teacherId,
        actorUserId: actorId,
        idempotencyPrefix: 'teacher-disable:teacher-1',
      }),
    ).resolves.toEqual({ endedSessionIds: [sessionId] });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(8);
    const statements = tx.$executeRaw.mock.calls.map(([query]) =>
      sqlText(query),
    );
    expect(
      statements.some((query) =>
        query.includes('UPDATE app.session_join_info'),
      ),
    ).toBe(true);
    expect(
      statements.some((query) =>
        query.includes('UPDATE app.participant_credential'),
      ),
    ).toBe(true);
    expect(statements.some((query) => query.includes("status = 'ENDED'"))).toBe(
      true,
    );
    expect(statements.some((query) => query.includes("'SESSION_ENDED'"))).toBe(
      true,
    );
    expect(statements.some((query) => query.includes("'LEASE_RELEASED'"))).toBe(
      true,
    );
    expect(statements.some((query) => query.includes('DELETE FROM'))).toBe(
      false,
    );
  });

  it('does not issue lifecycle writes when the teacher has no in-progress activity', async () => {
    const transaction = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn(),
    };
    const repository = new TeacherActivityLifecycleRepository({
      client: { $queryRaw: jest.fn(), $transaction: jest.fn() },
    } as never);

    await expect(
      repository.endHostedActivitiesInTransaction(transaction as never, {
        hostUserId: teacherId,
        actorUserId: actorId,
        idempotencyPrefix: 'teacher-disable:teacher-1',
      }),
    ).resolves.toEqual({ endedSessionIds: [] });
    expect(transaction.$executeRaw).not.toHaveBeenCalled();
  });
});

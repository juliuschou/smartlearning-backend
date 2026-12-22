import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AuthConfig } from '../src/auth/auth.config';
import { PrismaService } from '../src/database/prisma.service';
import { Prisma } from '../generated/prisma-app/client';
import integrationTarget from '../tools/test-db/assert-integration-ready.cjs';
import {
  createApplication,
  createFixture,
  type Fixture,
} from './accounts-integration-fixture';

const { assertTestTarget, loadTarget } = integrationTarget as {
  assertTestTarget: (
    runId: string,
    options: { requireEmpty: boolean; expectedDatabaseUrl: string },
  ) => Promise<{ database: string }>;
  loadTarget: (runId: string) => { databaseUrl: string };
};

interface SessionClient {
  csrfToken: string;
  client: ReturnType<typeof request.agent>;
}

describe('M06 teaching activities on a verified test database', () => {
  let app: Awaited<ReturnType<typeof createApplication>> | undefined;
  let prisma: PrismaService['client'] | undefined;
  let fixture: Fixture | undefined;
  let origin = '';
  let teacherSession: SessionClient | undefined;
  let adminSession: SessionClient | undefined;
  let questionSetId = '';

  beforeAll(async () => {
    const runId = process.env.TEST_DB_RUN_ID;
    if (!runId) {
      throw new Error(
        'Set TEST_DB_RUN_ID to the explicit local test database run ID.',
      );
    }
    if (process.env.NODE_ENV !== 'test') {
      throw new Error('Set NODE_ENV=test for the M06 integration suite.');
    }

    const { databaseUrl } = loadTarget(runId);
    const verified = await assertTestTarget(runId, {
      requireEmpty: true,
      expectedDatabaseUrl: databaseUrl,
    });
    if (verified.database !== 'smartlearning_test') {
      throw new Error(
        'Integration DB identity verification returned an unexpected target.',
      );
    }

    app = await createApplication(databaseUrl);
    const config = app.get(AuthConfig);
    const configuredOrigin = config.allowedOrigins.values().next().value;
    if (!configuredOrigin) {
      throw new Error(
        'The test configuration must contain an exact CORS_ORIGIN.',
      );
    }
    origin = configuredOrigin;
    process.env.PUBLIC_APP_URL = origin;
    prisma = app.get(PrismaService).client;
    fixture = await createFixture(prisma);
    teacherSession = await loginAs(fixture.accounts.teacher.email);
    adminSession = await loginAs(fixture.accounts.admin.email);

    const questionSet = await teacherSession!.client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({ name: `M06 integration ${randomUUID()}` })
      .expect(201);
    questionSetId = questionSet.body.questionSetId as string;
    await teacherSession!.client
      .post(`/question-sets/${questionSetId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({
        stem: 'Which option is correct?',
        questionType: 'SINGLE_CHOICE',
        options: [
          { optionText: 'Correct option', isCorrect: true },
          { optionText: 'Incorrect option', isCorrect: false },
        ],
      })
      .expect(201);
  });

  afterAll(async () => {
    await app?.close();
  });

  async function loginAs(email: string): Promise<SessionClient> {
    const client = request.agent(app!.getHttpServer());
    const csrf = await client.get('/auth/csrf').expect(200);
    const login = await client
      .post('/auth/login')
      .set('Origin', origin)
      .set('x-csrf-token', csrf.body.csrfToken as string)
      .send({ email, password: fixture!.password })
      .expect(200);
    return { client, csrfToken: login.body.csrfToken as string };
  }

  function createActivity(title: string, idempotencyKey: string) {
    return teacherSession!.client
      .post('/activities')
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .set('Idempotency-Key', idempotencyKey)
      .send({ title, questionSetId });
  }

  it('creates immutable snapshots, scopes ownership, preserves team history, rotates join information, and ends idempotently', async () => {
    const createKey = `m06-create-${randomUUID()}`;
    const created = await createActivity('M06 activity', createKey).expect(201);
    const activityId = created.body.activityId as string;
    expect(created.body).toMatchObject({
      title: 'M06 activity',
      status: 'NOT_STARTED',
      groupingMode: 'INDIVIDUAL',
      leaderboardMode: 'NONE',
      scoringEnabled: false,
      questionCount: 1,
      teamCount: 0,
    });
    expect(created.body).not.toHaveProperty('questions');
    expect(created.body).not.toHaveProperty('options');

    const replay = await createActivity('M06 activity', createKey).expect(201);
    expect(replay.body.activityId).toBe(activityId);
    await createActivity('different content', createKey)
      .expect(409)
      .then(({ body }) => {
        expect(body.code).toBe('M06_IDEMPOTENCY_KEY_CONFLICT');
      });

    const detail = await teacherSession!.client
      .get(`/activities/${activityId}`)
      .expect(200);
    expect(detail.body.activityId).toBe(activityId);
    const list = await teacherSession!.client.get('/activities').expect(200);
    expect(
      list.body.items.map(({ activityId: id }: { activityId: string }) => id),
    ).toContain(activityId);
    expect(list.body).toMatchObject({
      page: 1,
      limit: 20,
      totalItems: 1,
      totalPages: 1,
      hasNextPage: false,
    });
    await teacherSession!.client
      .get('/activities')
      .query({ limit: 101 })
      .expect(400);
    await teacherSession!.client.get(`/activities/${randomUUID()}`).expect(404);
    await adminSession!.client.get('/activities').expect(403);

    const secondTeacher = await prisma!.user_account.create({
      data: {
        email: `m06-other-${randomUUID()}@example.test`,
        email_verified: true,
        password_hash: (
          await prisma!.user_account.findUniqueOrThrow({
            where: { id: fixture!.accounts.teacher.id },
            select: { password_hash: true },
          })
        ).password_hash,
        name: 'M06 other teacher',
        account_name: `m06-${randomUUID().slice(0, 12)}`,
        status: 'ACTIVE',
      },
      select: { id: true, email: true },
    });
    const teacherRole = await prisma!.role.findFirstOrThrow({
      where: { role_code: 'TEACHER' },
      select: { id: true },
    });
    await prisma!.user_role.create({
      data: { user_account_id: secondTeacher.id, role_id: teacherRole.id },
    });
    const otherTeacherSession = await loginAs(secondTeacher.email);
    await otherTeacherSession.client
      .get(`/activities/${activityId}`)
      .expect(404);

    await teacherSession!.client
      .patch(`/activities/${activityId}/settings`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({
        groupingMode: 'TEAM',
        leaderboardMode: 'TEAM',
        scoringEnabled: true,
        teamCount: 2,
        teamNames: ['Blue', 'Red'],
        anonymousMode: true,
        nicknameEnabled: false,
      })
      .expect(200);
    // 回歸：TEAM 活動只改 leaderboard_mode 時，不得因缺少 teamCount 而被拒。
    const leaderboardOnly = await teacherSession!.client
      .patch(`/activities/${activityId}/settings`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({ leaderboardMode: 'NONE' })
      .expect(200);
    expect(leaderboardOnly.body.leaderboardMode).toBe('NONE');
    expect(leaderboardOnly.body.teamNames).toEqual(['Blue', 'Red']);
    await teacherSession!.client
      .patch(`/activities/${activityId}/settings`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({ leaderboardMode: 'TEAM' })
      .expect(200);
    // 隊名是唯一來源：單獨送 teamCount 會被拒絕，且不得有任何部分變更。
    await teacherSession!.client
      .patch(`/activities/${activityId}/settings`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({ teamCount: 3 })
      .expect(400);
    // TEAM 模式隊名不足 2 隊時必須拒絕。
    await teacherSession!.client
      .patch(`/activities/${activityId}/settings`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({ teamNames: ['Only'] })
      .expect(400);
    await teacherSession!.client
      .post(`/activities/${activityId}/grouping/confirm`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .expect(200);
    const rebuilt = await teacherSession!.client
      .post(`/activities/${activityId}/grouping/unlock-rebuild`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({
        groupingMode: 'TEAM',
        leaderboardMode: 'TEAM',
        teamNames: ['Green', 'Gold'],
      })
      .expect(200);
    expect(rebuilt.body.teamNames).toEqual(['Green', 'Gold']);
    expect(rebuilt.body.anonymousMode).toBe(true);
    expect(rebuilt.body.nicknameEnabled).toBe(false);
    const archivedTeams = await prisma!.$queryRaw<
      Array<{ team_no: number; name: string }>
    >(Prisma.sql`
      SELECT team_no, name FROM app.session_team
      WHERE session_id = ${activityId}::uuid AND is_active = FALSE
      ORDER BY team_no
    `);
    expect(archivedTeams).toEqual([
      { team_no: 1, name: 'Blue' },
      { team_no: 2, name: 'Red' },
    ]);
    const activeTeams = await prisma!.$queryRaw<
      Array<{ team_no: number; name: string }>
    >(Prisma.sql`
      SELECT team_no, name FROM app.session_team
      WHERE session_id = ${activityId}::uuid AND is_active = TRUE
      ORDER BY team_no
    `);
    expect(activeTeams).toEqual([
      { team_no: 1, name: 'Green' },
      { team_no: 2, name: 'Gold' },
    ]);

    const joinKey = `m06-join-${randomUUID()}`;
    const joinInformation = await teacherSession!.client
      .post(`/activities/${activityId}/join-information`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .set('Idempotency-Key', joinKey)
      .expect(201);
    const joinRetry = await teacherSession!.client
      .post(`/activities/${activityId}/join-information`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .set('Idempotency-Key', joinKey)
      .expect(201);
    expect(joinRetry.body).toEqual(joinInformation.body);
    const rotated = await teacherSession!.client
      .post(`/activities/${activityId}/join-information`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .set('Idempotency-Key', `m06-join-${randomUUID()}`)
      .expect(201);
    expect(rotated.body.generation).toBe(joinInformation.body.generation + 1);
    await teacherSession!.client
      .post(`/activities/${activityId}/join-information/revoke`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .expect(200);
    expect(
      await prisma!.session_join_info.count({
        where: { session_id: activityId, is_active: true },
      }),
    ).toBe(0);

    await teacherSession!.client
      .post(`/activities/${activityId}/start`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .expect(200);
    const ended = await teacherSession!.client
      .post(`/activities/${activityId}/end`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .expect(200);
    expect(ended.body.status).toBe('ENDED');
    await teacherSession!.client
      .post(`/activities/${activityId}/end`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .expect(200);

    const triggerActivity = await createActivity(
      'M06 trigger activity',
      `m06-create-${randomUUID()}`,
    ).expect(201);
    const triggerActivityId = triggerActivity.body.activityId as string;
    await teacherSession!.client
      .patch(`/activities/${triggerActivityId}/settings`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({
        groupingMode: 'TEAM',
        leaderboardMode: 'TEAM',
        scoringEnabled: true,
        teamCount: 2,
        teamNames: ['Lock One', 'Lock Two'],
      })
      .expect(200);
    await teacherSession!.client
      .post(`/activities/${triggerActivityId}/start`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .expect(200);
    const snapshot = await prisma!.session_question.findFirstOrThrow({
      where: { session_id: triggerActivityId },
      select: { id: true },
    });
    await prisma!.$executeRaw(Prisma.sql`
      UPDATE app.session_question
      SET control_status = 'OPEN'::app.question_control_status_e
      WHERE id = ${snapshot.id}::uuid
    `);
    const lockedActivity = await prisma!.teaching_session.findUniqueOrThrow({
      where: { id: triggerActivityId },
      select: {
        first_scoring_opened: true,
        mode_locked: true,
        grouping_locked: true,
      },
    });
    expect(lockedActivity).toEqual({
      first_scoring_opened: true,
      mode_locked: true,
      grouping_locked: true,
    });
    const lockedTeams = await prisma!.$queryRaw<
      Array<{ locked_at: Date | null }>
    >(Prisma.sql`
      SELECT locked_at FROM app.session_team
      WHERE session_id = ${triggerActivityId}::uuid AND is_active
    `);
    expect(lockedTeams).toHaveLength(2);
    expect(lockedTeams.every(({ locked_at }) => locked_at !== null)).toBe(true);
  });
});

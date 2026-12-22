import request from 'supertest';
import { AuthConfig } from '../src/auth/auth.config';
import { PrismaService } from '../src/database/prisma.service';
import integrationTarget from '../tools/test-db/assert-integration-ready.cjs';

import {
  createApplication,
  createFixture,
  removeAccounts,
  removeFixture,
  type Fixture,
} from './accounts-integration-fixture';

const { assertTestTarget, loadTarget } = integrationTarget as {
  assertTestTarget: (
    runId: string,
    options: { requireEmpty: boolean; expectedDatabaseUrl: string },
  ) => Promise<{ database: string }>;
  loadTarget: (runId: string) => { databaseUrl: string };
};

describe('M03 teacher pagination on a verified test database', () => {
  let app: Awaited<ReturnType<typeof createApplication>> | undefined;
  let prisma: PrismaService['client'] | undefined;
  let fixture: Fixture | undefined;
  let origin: string;
  let retainedTeacherMarker: string | undefined;

  beforeAll(async () => {
    const runId = process.env.TEST_DB_RUN_ID;
    if (!runId)
      throw new Error(
        'Set TEST_DB_RUN_ID to the explicit local test database run ID.',
      );
    if (process.env.NODE_ENV !== 'test') {
      throw new Error('Set NODE_ENV=test for the teacher pagination suite.');
    }
    const { databaseUrl } = loadTarget(runId);
    const verified = await assertTestTarget(runId, {
      requireEmpty: process.env.TEST_TEACHER_PAGINATION_ALLOW_EXISTING !== '1',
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
    if (!configuredOrigin)
      throw new Error(
        'The test configuration must contain an exact CORS_ORIGIN.',
      );
    origin = configuredOrigin;
    prisma = app.get(PrismaService).client;
    fixture = await createFixture(prisma);
  });

  afterAll(async () => {
    let cleanupError: unknown;
    try {
      if (prisma && fixture) {
        if (retainedTeacherMarker) {
          await removeAccounts(prisma, [fixture.accounts.admin.id]);
        } else {
          await removeFixture(prisma, fixture);
        }
      }
    } catch (error) {
      cleanupError = error;
    } finally {
      await app?.close();
    }
    if (cleanupError) throw cleanupError;
    if (retainedTeacherMarker) {
      process.stdout.write(
        `Retained 45 test teachers. Search the teacher list for: ${retainedTeacherMarker}\n`,
      );
    }
  });

  async function loginAs(
    client: ReturnType<typeof request.agent>,
    email: string,
  ): Promise<string> {
    const csrf = await client.get('/auth/csrf').expect(200);
    const login = await client
      .post('/auth/login')
      .set('Origin', origin)
      .set('x-csrf-token', csrf.body.csrfToken as string)
      .send({ email, password: fixture!.password })
      .expect(200);
    return login.body.csrfToken as string;
  }

  it('paginates exactly 45 teachers', async () => {
    const db = prisma!;
    const { admin, teacher } = fixture!.accounts;
    const marker = teacher.email.slice(
      'm03-teacher-'.length,
      -'@example.test'.length,
    );
    const client = request.agent(app!.getHttpServer());
    await loginAs(client, admin.email);

    const extraIds = await db.$transaction(async (tx) => {
      const role = await tx.role.findFirstOrThrow({
        where: { role_code: 'TEACHER' },
        select: { id: true },
      });
      const { password_hash } = await tx.user_account.findUniqueOrThrow({
        where: { id: teacher.id },
        select: { password_hash: true },
      });
      const accounts = await tx.user_account.createManyAndReturn({
        data: Array.from({ length: 44 }, (_, index) => ({
          email: `m03-page-${index}-${marker}@example.test`,
          password_hash,
          account_name: `m03-page-${index}-${marker.slice(0, 12)}`,
          name: 'M03 Integration Fixture',
          status: 'INVITED',
        })),
        select: { id: true },
      });
      await tx.user_role.createMany({
        data: accounts.map(({ id }) => ({
          user_account_id: id,
          role_id: role.id,
        })),
      });
      return accounts.map(({ id }) => id);
    });
    fixture!.createdAccounts.push(...extraIds);

    const accountIds: string[] = [];
    for (const [index, count] of [20, 20, 5, 0].entries()) {
      const page = index + 1;
      const response = await client
        .get('/teachers')
        .query({ search: marker, sortBy: 'name', page })
        .expect(200);
      expect(response.body).toMatchObject({
        page,
        limit: 20,
        totalItems: 45,
        totalPages: 3,
        hasNextPage: page < 3,
      });
      expect(response.body.items).toHaveLength(count);
      const items = response.body.items as Array<{ accountId: string }>;
      accountIds.push(...items.map(({ accountId }) => accountId));
    }
    expect(accountIds).toEqual([teacher.id, ...extraIds].sort());
    expect(accountIds).not.toContain(admin.id);

    const empty = await client
      .get('/teachers')
      .query({ search: `missing-${marker}` })
      .expect(200);
    expect(empty.body).toMatchObject({
      items: [],
      page: 1,
      limit: 20,
      totalItems: 0,
      totalPages: 0,
      hasNextPage: false,
    });
    for (const limit of [0, 101]) {
      await client.get('/teachers').query({ limit }).expect(400);
    }
    if (process.env.TEST_TEACHER_PAGINATION_KEEP_TEACHERS === '1') {
      retainedTeacherMarker = marker;
    }
  });
});

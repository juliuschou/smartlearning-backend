import request from 'supertest';
import { AuthConfig } from '../src/auth/auth.config';
import { PrismaService } from '../src/database/prisma.service';
import integrationTarget from '../tools/test-db/assert-integration-ready.cjs';
import {
  createApplication,
  createFixture,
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

// The exact cleanup keys are verified absent before fixture creation. If cleanup
// ever fails, a later run stops instead of reusing or overwriting that record.
const idempotencyKey = 'teacher-batch-disable-integration-20261205';
const eventIdempotencyKey = `teacher-batch:${idempotencyKey}:account-event`;

describe('M03 teacher batch disable on a verified test database', () => {
  let app: Awaited<ReturnType<typeof createApplication>> | undefined;
  let prisma: PrismaService['client'] | undefined;
  let fixture: Fixture | undefined;
  let origin: string;

  beforeAll(async () => {
    const runId = process.env.TEST_DB_RUN_ID;
    if (!runId) {
      throw new Error(
        'Set TEST_DB_RUN_ID to the explicit test database run ID.',
      );
    }
    if (process.env.NODE_ENV !== 'test') {
      throw new Error(
        'Set NODE_ENV=test for the teacher batch integration test.',
      );
    }

    const { databaseUrl } = loadTarget(runId);
    const verified = await assertTestTarget(runId, {
      requireEmpty: false,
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
    prisma = app.get(PrismaService).client;

    const [existingBatch, existingEvent] = await Promise.all([
      prisma.batch_operation.findUnique({
        where: { idempotency_key: idempotencyKey },
      }),
      prisma.activity_event_log.findUnique({
        where: { idempotency_key: eventIdempotencyKey },
      }),
    ]);
    if (existingBatch || existingEvent) {
      throw new Error(
        'The exact teacher batch integration-test keys are already present; refusing to reuse them.',
      );
    }
    fixture = await createFixture(prisma);
  });

  afterAll(async () => {
    let cleanupError: unknown;
    try {
      if (prisma) {
        await prisma.activity_event_log.deleteMany({
          where: { idempotency_key: eventIdempotencyKey },
        });
        await prisma.batch_operation.deleteMany({
          where: { idempotency_key: idempotencyKey },
        });
        if (fixture) await removeFixture(prisma, fixture);
      }
    } catch (error) {
      cleanupError = error;
    } finally {
      await app?.close();
    }
    if (cleanupError) throw cleanupError;
  });

  async function loginAsAdmin(
    client: ReturnType<typeof request.agent>,
  ): Promise<string> {
    const csrf = await client.get('/auth/csrf').expect(200);
    const login = await client
      .post('/auth/login')
      .set('Origin', origin)
      .set('x-csrf-token', csrf.body.csrfToken as string)
      .send({
        email: fixture!.accounts.admin.email,
        password: fixture!.password,
      })
      .expect(200);
    return login.body.csrfToken as string;
  }

  it('disables one teacher and persists the batch result and typed audit event', async () => {
    if (!app || !prisma || !fixture) {
      throw new Error('Integration setup did not complete.');
    }

    const client = request.agent(app.getHttpServer());
    const csrfToken = await loginAsAdmin(client);
    const response = await client
      .post('/teachers/batch')
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .set('Idempotency-Key', idempotencyKey)
      .send({
        operation: 'DISABLE',
        items: [{ accountId: fixture.accounts.teacher.id }],
      })
      .expect(200);

    expect(response.body).toMatchObject({
      operation: 'DISABLE',
      status: 'COMPLETED',
      itemCount: 1,
      items: [{ accountId: fixture.accounts.teacher.id, status: 'APPLIED' }],
    });

    const account = await prisma.user_account.findUniqueOrThrow({
      where: { id: fixture.accounts.teacher.id },
    });
    expect(account.status).toBe('DISABLED');

    const batch = await prisma.batch_operation.findUniqueOrThrow({
      where: { idempotency_key: idempotencyKey },
    });
    expect(batch.status).toBe('COMPLETED');
    expect(batch.payload).toMatchObject({
      response: {
        batchId: batch.id,
        operation: 'DISABLE',
        status: 'COMPLETED',
        itemCount: 1,
      },
    });

    const event = await prisma.activity_event_log.findUniqueOrThrow({
      where: { idempotency_key: eventIdempotencyKey },
    });
    expect(event.kind).toBe('ACCOUNT_BATCH');
    expect(event.detail).toEqual({
      batchId: batch.id,
      operation: 'DISABLE',
      itemCount: 1,
    });
  });
});

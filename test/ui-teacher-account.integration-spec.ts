import request from 'supertest';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { AuthConfig } from '../src/auth/auth.config';
import { PrismaService } from '../src/database/prisma.service';
import integrationTarget from '../tools/test-db/assert-integration-ready.cjs';
import { createApplication } from './accounts-integration-fixture';

const { assertTestTarget, loadTarget } = integrationTarget as {
  assertTestTarget: (
    runId: string,
    options: { requireEmpty: boolean; expectedDatabaseUrl: string },
  ) => Promise<{ database: string }>;
  loadTarget: (runId: string) => { databaseUrl: string };
};

// 這個 suite 的目的不是驗證帳號建立流程，而是「讓畫面測試有一個可登入的老師」。
// 因此它刻意：
//   - 不要求空 DB（沿用 TEST_TEACHER_PAGINATION_ALLOW_EXISTING 的既有授權模式）
//   - 不刪除任何資料，帳號建立後保留，可直接拿去登入 UI
//   - 以 Email 為冪等鍵：已存在就更新密碼／狀態／角色，不長出重複帳號
// 與「自動整合測試 fixture」的差別：fixture 用完即清，這裡是刻意保留的測試資料。

const EMAIL = process.env.UI_TEACHER_EMAIL ?? 'xyz@gmail.com';
const PASSWORD = process.env.UI_TEACHER_PASSWORD ?? 'xyzxyz12';
const NAME = process.env.UI_TEACHER_NAME ?? 'UI 測試老師';
const ACCOUNT_NAME = 'teacher-ui-fixture';

type Prisma = PrismaService['client'];

async function provisionTeacher(
  db: Prisma,
  input: { email: string; password: string; name: string },
) {
  const passwordHash = await argon2.hash(input.password);
  const teacherRole = await db.role.findFirstOrThrow({
    where: { role_code: 'TEACHER' },
    select: { id: true },
  });

  // 先確認同名帳號不屬於別人，避免覆蓋不相關的既有帳號。
  const byName = await db.user_account.findFirst({
    where: { account_name: ACCOUNT_NAME },
    select: { id: true, email: true },
  });
  if (byName && byName.email.toLowerCase() !== input.email.toLowerCase()) {
    throw new Error(
      `account_name ${ACCOUNT_NAME} 已屬於 ${byName.email}；拒絕覆蓋不相關帳號。請改用 UI_TEACHER_EMAIL，或先處理該筆帳號。`,
    );
  }

  return db.$transaction(async (tx) => {
    const existing = await tx.user_account.findFirst({
      where: { email: { equals: input.email, mode: 'insensitive' } },
      select: { id: true },
    });

    const upserted = existing
      ? await tx.user_account.update({
          where: { id: existing.id },
          data: {
            email: input.email,
            email_verified: true,
            password_hash: passwordHash,
            name: input.name,
            status: 'ACTIVE',
            updated_at: new Date(),
          },
          select: { id: true, email: true, account_name: true, status: true },
        })
      : await tx.user_account.create({
          data: {
            email: input.email,
            email_verified: true,
            password_hash: passwordHash,
            name: input.name,
            account_name: ACCOUNT_NAME,
            status: 'ACTIVE',
          },
          select: { id: true, email: true, account_name: true, status: true },
        });

    // 冪等地把角色調整成恰好 TEACHER（移除多餘的 SYSTEM_ADMIN 等）。
    await tx.user_role.deleteMany({
      where: {
        user_account_id: upserted.id,
        role_id: { not: teacherRole.id },
      },
    });
    await tx.user_role.upsert({
      where: {
        user_account_id_role_id: {
          user_account_id: upserted.id,
          role_id: teacherRole.id,
        },
      },
      create: { user_account_id: upserted.id, role_id: teacherRole.id },
      update: {},
    });

    return upserted;
  });
}

describe('provision a reusable UI teacher account', () => {
  let app: Awaited<ReturnType<typeof createApplication>> | undefined;
  let prisma: Prisma | undefined;
  let origin: string;

  beforeAll(async () => {
    const runId = process.env.TEST_DB_RUN_ID;
    if (!runId)
      throw new Error(
        'Set TEST_DB_RUN_ID to the explicit local test database run ID.',
      );
    if (process.env.NODE_ENV !== 'test') {
      throw new Error(
        'Set NODE_ENV=test for the UI teacher provisioning suite.',
      );
    }
    const { databaseUrl } = loadTarget(runId);
    const verified = await assertTestTarget(runId, {
      // 刻意允許既有資料：這個 run 可能已有 bootstrap 管理員或其他 UI 測試資料。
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
    if (!configuredOrigin)
      throw new Error(
        'The test configuration must contain an exact CORS_ORIGIN.',
      );
    origin = configuredOrigin;
    prisma = app.get(PrismaService).client;
  });

  afterAll(async () => {
    // 不清理：帳號必須留著給畫面測試使用。
    await app?.close();
  });

  async function login(email: string, password: string) {
    const client = request.agent(app!.getHttpServer());
    const csrf = await client.get('/auth/csrf').expect(200);
    const response = await client
      .post('/auth/login')
      .set('Origin', origin)
      .set('x-csrf-token', csrf.body.csrfToken as string)
      .send({ email, password })
      .expect(200);
    expect(response.body.authenticated).toBe(true);
    return client;
  }

  it('creates the teacher account and can log in with it', async () => {
    const account = await provisionTeacher(prisma!, {
      email: EMAIL,
      password: PASSWORD,
      name: NAME,
    });
    expect(account.status).toBe('ACTIVE');

    const client = await login(account.email, PASSWORD);
    const me = await client.get('/auth/me').expect(200);
    expect(me.body).toMatchObject({ email: account.email, name: NAME });

    process.stdout.write(
      `\nUI 測試老師已就緒：${account.email}（角色 TEACHER，狀態 ${account.status}）\n` +
        `可用這組 Email／密碼登入 http://localhost:3001/login 進行畫面測試。\n` +
        `此帳號刻意保留，測試結束不會清除。\n`,
    );
  }, 30000);

  it('is idempotent: re-running refreshes the password without creating a duplicate', async () => {
    const db = prisma!;
    const before = await db.user_account.count({
      where: { email: { equals: EMAIL, mode: 'insensitive' } },
    });
    expect(before).toBe(1);

    const rotated = `p-${randomUUID()}`;
    const again = await provisionTeacher(db, {
      email: EMAIL,
      password: rotated,
      name: NAME,
    });
    expect(again.id).toBeDefined();

    const after = await db.user_account.count({
      where: { email: { equals: EMAIL, mode: 'insensitive' } },
    });
    expect(after).toBe(1);
    expect(again.email.toLowerCase()).toBe(EMAIL.toLowerCase());

    // 新密碼可登入；舊密碼已失效。
    await login(EMAIL, rotated);
    const client = request.agent(app!.getHttpServer());
    const csrf = await client.get('/auth/csrf').expect(200);
    await client
      .post('/auth/login')
      .set('Origin', origin)
      .set('x-csrf-token', csrf.body.csrfToken as string)
      .send({ email: EMAIL, password: PASSWORD })
      .expect(401);

    // 復原成預期密碼，讓畫面測試用的就是 PASSWORD。
    await provisionTeacher(db, {
      email: EMAIL,
      password: PASSWORD,
      name: NAME,
    });
  }, 30000);

  it('grants exactly the TEACHER role', async () => {
    const account = await prisma!.user_account.findFirstOrThrow({
      where: { email: { equals: EMAIL, mode: 'insensitive' } },
      select: { id: true },
    });
    const assignments = await prisma!.user_role.findMany({
      where: { user_account_id: account.id },
      select: { role_id: true },
    });
    const roles = await prisma!.role.findMany({
      where: { id: { in: assignments.map((row) => row.role_id) } },
      select: { role_code: true },
    });
    expect(roles.map((row) => row.role_code)).toEqual(['TEACHER']);
  });
});

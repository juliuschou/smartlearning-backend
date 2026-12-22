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

interface SessionClient {
  csrfToken: string;
  client: ReturnType<typeof request.agent>;
}

describe('M05 question sets on a verified test database', () => {
  let app: Awaited<ReturnType<typeof createApplication>> | undefined;
  let prisma: PrismaService['client'] | undefined;
  let fixture: Fixture | undefined;
  let origin: string;
  let teacherSession: SessionClient | undefined;

  beforeAll(async () => {
    const runId = process.env.TEST_DB_RUN_ID;
    if (!runId)
      throw new Error(
        'Set TEST_DB_RUN_ID to the explicit local test database run ID.',
      );
    if (process.env.NODE_ENV !== 'test') {
      throw new Error('Set NODE_ENV=test for the question set suite.');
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
    if (!configuredOrigin)
      throw new Error(
        'The test configuration must contain an exact CORS_ORIGIN.',
      );
    origin = configuredOrigin;
    prisma = app.get(PrismaService).client;
    fixture = await createFixture(prisma);
    // TEACHER 預設權限含 M05_READ/M05_WRITE；SYSTEM_ADMIN 不含任何 M05 權限。
    teacherSession = await loginAs(fixture.accounts.teacher.email);
  });

  afterAll(async () => {
    let cleanupError: unknown;
    try {
      // question_set → question/question_option（CASCADE）/question_set_tag/tag
      // 不在帳號 fixture 的級聯範圍內，先手動清掉再刪帳號。
      if (prisma && fixture) {
        // 先清 M05 資料（含 fixture 外建立的帳號之題庫／標籤），再刪帳號。
        const ownerIds = fixture.createdAccounts.concat(
          Object.values(fixture.accounts).map((account) => account.id),
        );
        await prisma.question_set.deleteMany({
          where: { owner_user_id: { in: ownerIds } },
        });
        await prisma.tag.deleteMany({
          where: { owner_user_id: { in: ownerIds } },
        });
        await removeFixture(prisma, fixture);
      }
    } catch (error) {
      cleanupError = error;
    } finally {
      await app?.close();
    }
    if (cleanupError) throw cleanupError;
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

  const singleChoicePayload = () => ({
    stem: '下列何者正確？',
    questionType: 'SINGLE_CHOICE',
    options: [
      { optionText: '甲', isCorrect: true },
      { optionText: '乙', isCorrect: false },
    ],
  });

  it('covers create, questions, tags, copy, search, soft delete and restore (M05 teacher)', async () => {
    const { client, csrfToken } = teacherSession!;

    // 建立題庫：名稱必填、topic/description 選填（trim 後空字串視為未填）
    const created = await client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ name: '  代數基礎  ', topic: ' 數學 ', description: '' })
      .expect(201);
    expect(created.body).toMatchObject({
      name: '代數基礎',
      topic: '數學',
      description: null,
    });
    const setId = created.body.questionSetId as string;

    // 名稱去除前後空白後為空 → 拒絕
    await client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ name: '   ' })
      .expect(400);

    // 明細：一開始 0 題
    const detail = await client.get(`/question-sets/${setId}`).expect(200);
    expect(detail.body.questions).toEqual([]);

    // 題型規則：單選需要恰好一個正解 + 至少兩選項
    await client
      .post(`/question-sets/${setId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ stem: 'x', questionType: 'SINGLE_CHOICE', options: [] })
      .expect(400);
    await client
      .post(`/question-sets/${setId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: 'x',
        questionType: 'SINGLE_CHOICE',
        options: [
          { optionText: '甲', isCorrect: false },
          { optionText: '乙', isCorrect: false },
        ],
      })
      .expect(400);
    // 投票至少須有兩個選項（但不設定正解）
    await client
      .post(`/question-sets/${setId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '意見？',
        questionType: 'VOTE',
        options: [{ optionText: 'a', isCorrect: false }],
      })
      .expect(400);
    // 選項修剪後重複 → 拒絕
    await client
      .post(`/question-sets/${setId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: 'x',
        questionType: 'SINGLE_CHOICE',
        options: [
          { optionText: '甲', isCorrect: true },
          { optionText: ' 甲 ', isCorrect: false },
        ],
      })
      .expect(400);

    // 成功新增兩題（投票、單選），排序連續；投票選項皆不標記正解
    await client
      .post(`/question-sets/${setId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '第一題？',
        questionType: 'VOTE',
        options: [
          { optionText: '捷運', isCorrect: false },
          { optionText: '公車', isCorrect: false },
        ],
      })
      .expect(201);
    const afterQuestions = await client
      .post(`/question-sets/${setId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send(singleChoicePayload())
      .expect(201);
    const questions = afterQuestions.body.questions as Array<{
      questionId: string;
      sortOrder: number;
      questionType: string;
      options: Array<{
        optionText: string;
        isCorrect: boolean;
        sortOrder: number;
      }>;
    }>;
    expect(questions.map(({ sortOrder }) => sortOrder)).toEqual([1, 2]);
    expect(questions[0]).toMatchObject({
      stem: '第一題？',
      questionType: 'VOTE',
      options: [
        { optionText: '捷運', isCorrect: false, sortOrder: 1 },
        { optionText: '公車', isCorrect: false, sortOrder: 2 },
      ],
    });
    expect(
      questions[1].options.map(({ optionText, isCorrect, sortOrder }) => ({
        optionText,
        isCorrect,
        sortOrder,
      })),
    ).toEqual([
      { optionText: '甲', isCorrect: true, sortOrder: 1 },
      { optionText: '乙', isCorrect: false, sortOrder: 2 },
    ]);

    // 整題取代：題幹、題型、選項一次提交
    const patched = await client
      .patch(`/question-sets/${setId}/questions/${questions[1].questionId}`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '改寫後的題目？',
        questionType: 'MULTIPLE_CHOICE',
        options: [
          { optionText: '甲', isCorrect: true },
          { optionText: '乙', isCorrect: true },
          { optionText: '丙', isCorrect: false },
        ],
      })
      .expect(200);
    expect(patched.body.questions[1]).toMatchObject({
      stem: '改寫後的題目？',
      questionType: 'MULTIPLE_CHOICE',
    });
    expect(patched.body.questions[1].options).toHaveLength(3);

    // 標籤：完整集合原子重設；去首尾空白、不分大小寫去重
    const withTags = await client
      .put(`/question-sets/${setId}/tags`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ tags: ['  幾何  ', '代數', '幾何'] })
      .expect(200);
    expect(withTags.body.tags.sort()).toEqual(['代數', '幾何']);
    expect(withTags.body.updatedAt > created.body.createdAt).toBe(true);

    // 更新題庫欄位
    const updated = await client
      .patch(`/question-sets/${setId}`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ name: '代數進階' })
      .expect(200);
    expect(updated.body.name).toBe('代數進階');

    // 複製：名稱（副本）、內容獨立
    const copy = await client
      .post(`/question-sets/${setId}/copy`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(201);
    expect(copy.body.name).toBe('代數進階（副本）');
    expect(copy.body.copiedFromQuestionSetId).toBe(setId);
    expect((copy.body.questions as unknown[]).length).toBe(2);
    expect(copy.body.tags.sort()).toEqual(['代數', '幾何']);
    const copyId = copy.body.questionSetId as string;

    // 修改副本不動來源
    await client
      .patch(
        `/question-sets/${copyId}/questions/${copy.body.questions[1].questionId}`,
      )
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ ...singleChoicePayload(), stem: '只有副本被改' })
      .expect(200);
    const sourceAfterCopyEdit = await client
      .get(`/question-sets/${setId}`)
      .expect(200);
    expect(sourceAfterCopyEdit.body.questions[1].stem).toBe('改寫後的題目？');

    // 再次複製：流水號
    const secondCopy = await client
      .post(`/question-sets/${setId}/copy`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(201);
    expect(secondCopy.body.name).toBe('代數進階（副本）2');

    // 搜尋：不分大小寫部分比對（名稱）、標籤篩選；空查詢列全部
    const byName = await client
      .get('/question-sets')
      .query({ search: '代數進階（副本' })
      .expect(200);
    expect(
      byName.body.items.map(({ name }: { name: string }) => name).sort(),
    ).toEqual(['代數進階（副本）', '代數進階（副本）2']);
    const byTag = await client
      .get('/question-sets')
      .query({ tag: '幾何' })
      .expect(200);
    expect((byTag.body.items as unknown[]).length).toBe(3);
    const noMatch = await client
      .get('/question-sets')
      .query({ search: '不存在的題庫' })
      .expect(200);
    expect(noMatch.body.items).toEqual([]);

    // 分頁契約：limit 上限與無效參數
    await client.get('/question-sets').query({ limit: 101 }).expect(400);
    await client.get('/question-sets').query({ limit: 0 }).expect(400);

    // 刪除題目：其後題目重排
    const beforeDeletion = await client
      .get(`/question-sets/${setId}`)
      .expect(200);
    const firstQuestionId = (
      beforeDeletion.body.questions[0] as {
        questionId: string;
      }
    ).questionId;
    const afterDeletion = await client
      .delete(`/question-sets/${setId}/questions/${firstQuestionId}`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(200);
    expect(
      (afterDeletion.body.questions as Array<{ sortOrder: number }>).map(
        ({ sortOrder }) => sortOrder,
      ),
    ).toEqual([1]);

    // 軟刪除：一般清單隱藏 → 回收桶可見 → 復原
    const deleted = await client
      .delete(`/question-sets/${setId}`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(200);
    expect(deleted.body.isDeleted).toBe(true);
    const normalList = await client.get('/question-sets').expect(200);
    const normalListIds = normalList.body.items.map(
      ({ questionSetId }: { questionSetId: string }) => questionSetId,
    );
    expect(normalListIds).not.toContain(setId);
    const trash = await client
      .get('/question-sets')
      .query({ deleted: 'true' })
      .expect(200);
    expect(
      trash.body.items.map(
        ({ questionSetId }: { questionSetId: string }) => questionSetId,
      ),
    ).toContain(setId);
    const restored = await client
      .post(`/question-sets/${setId}/restore`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(200);
    expect(restored.body.isDeleted).toBe(false);
    expect((restored.body.questions as unknown[]).length).toBe(1);

    // 冪等：重複軟刪除／復原皆成功不錯誤
    await client
      .delete(`/question-sets/${setId}`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(200);
    await client
      .delete(`/question-sets/${setId}`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(200);
    await client
      .post(`/question-sets/${setId}/restore`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(200);
    await client
      .post(`/question-sets/${setId}/restore`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .expect(200);
  });

  it('rejects a caller without M05 permission (SYSTEM_ADMIN has no M05)', async () => {
    // admin（SYSTEM_ADMIN）預設權限不含 M05_READ／M05_WRITE。
    const adminSession = await loginAs(fixture!.accounts.admin.email);
    await adminSession.client.get('/question-sets').expect(403);
    await adminSession.client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', adminSession.csrfToken)
      .send({ name: 'x' })
      .expect(403);
  });

  it('rejects non-owners without leaking existence (M05 ownership, BR-002)', async () => {
    const { client, csrfToken } = teacherSession!;

    // 老師 A（teacherSession）建 A-1；用另一個老師帳號建 B 後互查皆 404。
    const a = await client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ name: '老師甲的題庫', copiedFromSetIdNote: undefined })
      .expect(201);
    const aId = a.body.questionSetId as string;
    expect(a.body).not.toHaveProperty('copiedFromSetIdNote');

    // 建立第二個老師帳號（有 TEACHER 角色，可登入）。
    const suffix = Date.now();
    const otherTeacher = await prisma!.user_account.create({
      data: {
        email: `m05-other-teacher-${suffix}@example.test`,
        email_verified: true,
        password_hash: (
          await prisma!.user_account.findUniqueOrThrow({
            where: { id: fixture!.accounts.teacher.id },
            select: { password_hash: true },
          })
        ).password_hash,
        name: 'M05 other teacher',
        account_name: `m05-other-${suffix}`,
        status: 'ACTIVE',
      },
    });
    fixture!.createdAccounts.push(otherTeacher.id);
    const teacherRole = await prisma!.role.findFirstOrThrow({
      where: { role_code: 'TEACHER' },
      select: { id: true },
    });
    await prisma!.user_role.create({
      data: { user_account_id: otherTeacher.id, role_id: teacherRole.id },
    });
    const otherSession = await loginAs(otherTeacher.email);
    const b = await otherSession.client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', otherSession.csrfToken)
      .send({ name: '老師乙的題庫' })
      .expect(201);
    const bId = b.body.questionSetId as string;

    // 跨老師存取一律 404（不洩漏題庫存在與否）
    await teacherSession!.client.get(`/question-sets/${bId}`).expect(404);
    await teacherSession!.client
      .patch(`/question-sets/${bId}`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({ name: '改名' })
      .expect(404);
    await teacherSession!.client
      .delete(`/question-sets/${bId}`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .expect(404);
    await teacherSession!.client
      .post(`/question-sets/${bId}/copy`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .expect(404);
    await teacherSession!.client
      .put(`/question-sets/${bId}/tags`)
      .set('Origin', origin)
      .set('x-csrf-token', teacherSession!.csrfToken)
      .send({ tags: ['偷改標籤'] })
      .expect(404);
    await otherSession.client.get(`/question-sets/${aId}`).expect(404);

    // 清單互相不可見
    const listForA = await otherSession.client
      .get('/question-sets')
      .expect(200);
    expect(
      listForA.body.items.map(
        ({ questionSetId }: { questionSetId: string }) => questionSetId,
      ),
    ).not.toContain(aId);
    const listForTeacher = await client.get('/question-sets').expect(200);
    expect(
      listForTeacher.body.items.map(
        ({ questionSetId }: { questionSetId: string }) => questionSetId,
      ),
    ).not.toContain(bId);
  });
});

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

interface QuestionOptionBody {
  optionText: string;
  isCorrect: boolean;
  sortOrder: number;
}

interface QuestionBody {
  questionId: string;
  stem: string;
  questionType: string;
  sortOrder: number;
  options: QuestionOptionBody[];
}

/**
 * 依「維護題庫：資訊安全基礎」畫面情境（M05-01～M05-04）建立題庫與三種題型的題目。
 *
 * 本套件只驗證 API 行為，不要求資料庫是乾淨基線（依使用者指示）：
 * 仍保留 run ID 與容器身分驗證，確保不會連到開發／共用資料庫；
 * 但不檢查 app 業務表是否為 0 筆，因此可在已有人工 UI 資料的專用 test run 上執行。
 */
describe('M05 建立題庫與題目（資訊安全基礎情境）', () => {
  let app: Awaited<ReturnType<typeof createApplication>> | undefined;
  let prisma: PrismaService['client'] | undefined;
  let fixture: Fixture | undefined;
  let origin: string;
  let teacherSession: SessionClient | undefined;

  beforeAll(async () => {
    const runId = process.env.TEST_DB_RUN_ID;
    if (!runId) {
      throw new Error(
        'Set TEST_DB_RUN_ID to the explicit local test database run ID.',
      );
    }
    if (process.env.NODE_ENV !== 'test') {
      throw new Error('Set NODE_ENV=test for the question set creation suite.');
    }

    // 使用者指示不檢查資料庫是否乾淨：requireEmpty=false。
    // 仍驗證 run 身分、容器與 migration，避免誤連開發或共用資料庫。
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
    fixture = await createFixture(prisma);
    // TEACHER 預設具備 M05_READ／M05_WRITE。
    teacherSession = await loginAs(fixture.accounts.teacher.email);
  });

  afterAll(async () => {
    let cleanupError: unknown;
    try {
      // question/question_option 由 question_set 級聯刪除；tag 沒有指向
      // question_set 的外鍵，必須依 owner 另外清除。fixture 內的帳號一併移除。
      if (prisma && fixture) {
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

  it('建立題庫後可加入單選、多選與投票題目，並完整讀回', async () => {
    const { client, csrfToken } = teacherSession!;

    // 1. 維護題庫表單：名稱必填；主題、描述選填。
    const created = await client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        name: '  資訊安全基礎  ',
        topic: ' 資訊安全 ',
        description: ' 授課用基本概念題庫 ',
      })
      .expect(201);
    expect(created.body).toMatchObject({
      name: '資訊安全基礎',
      topic: '資訊安全',
      description: '授課用基本概念題庫',
      tags: [],
      questionCount: 0,
      isDeleted: false,
      copiedFromQuestionSetId: null,
      questions: [],
    });
    const questionSetId = created.body.questionSetId as string;
    expect(questionSetId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    // 2. 標籤欄位在畫面上以空白分隔輸入「新人訓練 資安」，API 契約收完整集合。
    const tagged = await client
      .put(`/question-sets/${questionSetId}/tags`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ tags: ['新人訓練', '資安'] })
      .expect(200);
    expect([...tagged.body.tags].sort()).toEqual(['新人訓練', '資安'].sort());

    // 3. 第一題：單選，四個選項、恰一個正解。
    await client
      .post(`/question-sets/${questionSetId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '下列何者最適合作為主要帳號的登入密碼？',
        questionType: 'SINGLE_CHOICE',
        options: [
          { optionText: '12345678', isCorrect: false },
          { optionText: '我的生日', isCorrect: false },
          { optionText: 'P@ssw0rd!2026 這是一段長密碼', isCorrect: true },
          { optionText: '與帳號名稱相同', isCorrect: false },
        ],
      })
      .expect(201);

    // 4. 第二題：多選，四個選項、兩個正解。
    await client
      .post(`/question-sets/${questionSetId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '關於釣魚信件的特徵，下列哪些正確？（全對才答對）',
        questionType: 'MULTIPLE_CHOICE',
        options: [
          { optionText: '要求點擊不明連結', isCorrect: true },
          { optionText: '提供官方客服專線且可回撥驗證', isCorrect: false },
          { optionText: '要求提供帳號密碼', isCorrect: true },
          { optionText: '使用公司內部正式公文格式', isCorrect: false },
        ],
      })
      .expect(201);

    // 5. 第三題：投票，五個選項，皆不標記正解（畫面顯示「無標準答案」）。
    const afterVote = await client
      .post(`/question-sets/${questionSetId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '你今天通勤主要使用什麼方式？',
        questionType: 'VOTE',
        options: [
          { optionText: '捷運', isCorrect: false },
          { optionText: '公車', isCorrect: false },
          { optionText: '開車/騎車', isCorrect: false },
          { optionText: '步行', isCorrect: false },
          { optionText: '其他', isCorrect: false },
        ],
      })
      .expect(201);

    // 6. 每次新增都回傳整份明細；排序在題庫範圍內從 1 連續遞增。
    const returned = afterVote.body.questions as QuestionBody[];
    expect(returned.map(({ sortOrder }) => sortOrder)).toEqual([1, 2, 3]);
    expect(afterVote.body.questionCount).toBe(3);

    // 7. 重新讀取明細：題幹、題型、選項順序與正解皆與畫面一致。
    const detail = await client
      .get(`/question-sets/${questionSetId}`)
      .expect(200);
    expect(detail.body).toMatchObject({
      name: '資訊安全基礎',
      topic: '資訊安全',
      description: '授課用基本概念題庫',
      questionCount: 3,
      isDeleted: false,
    });
    expect([...detail.body.tags].sort()).toEqual(['新人訓練', '資安'].sort());

    const questions = detail.body.questions as QuestionBody[];
    expect(questions.map(({ stem }) => stem)).toEqual([
      '下列何者最適合作為主要帳號的登入密碼？',
      '關於釣魚信件的特徵，下列哪些正確？（全對才答對）',
      '你今天通勤主要使用什麼方式？',
    ]);
    expect(questions.map(({ questionType }) => questionType)).toEqual([
      'SINGLE_CHOICE',
      'MULTIPLE_CHOICE',
      'VOTE',
    ]);

    // 各題選項：依提交順序由 1 開始排序。
    const optionView = (question: QuestionBody) =>
      question.options.map(({ optionText, isCorrect, sortOrder }) => ({
        optionText,
        isCorrect,
        sortOrder,
      }));
    expect(questions[0].options).toHaveLength(4);
    expect(optionView(questions[0])).toEqual([
      { optionText: '12345678', isCorrect: false, sortOrder: 1 },
      { optionText: '我的生日', isCorrect: false, sortOrder: 2 },
      {
        optionText: 'P@ssw0rd!2026 這是一段長密碼',
        isCorrect: true,
        sortOrder: 3,
      },
      { optionText: '與帳號名稱相同', isCorrect: false, sortOrder: 4 },
    ]);
    expect(optionView(questions[1])).toEqual([
      { optionText: '要求點擊不明連結', isCorrect: true, sortOrder: 1 },
      {
        optionText: '提供官方客服專線且可回撥驗證',
        isCorrect: false,
        sortOrder: 2,
      },
      { optionText: '要求提供帳號密碼', isCorrect: true, sortOrder: 3 },
      {
        optionText: '使用公司內部正式公文格式',
        isCorrect: false,
        sortOrder: 4,
      },
    ]);
    // 投票題沒有標準答案；「無標準答案」在 API 上就是所有 isCorrect=false。
    expect(optionView(questions[2])).toEqual([
      { optionText: '捷運', isCorrect: false, sortOrder: 1 },
      { optionText: '公車', isCorrect: false, sortOrder: 2 },
      { optionText: '開車/騎車', isCorrect: false, sortOrder: 3 },
      { optionText: '步行', isCorrect: false, sortOrder: 4 },
      { optionText: '其他', isCorrect: false, sortOrder: 5 },
    ]);

    // 8. 清單查詢：標籤篩選找得到，摘要帶題數與標籤。
    const listed = await client
      .get('/question-sets')
      .query({ tag: '資安' })
      .expect(200);
    const summary = (
      listed.body.items as Array<{
        questionSetId: string;
        questionCount: number;
        tags: string[];
      }>
    ).find(({ questionSetId: id }) => id === questionSetId);
    expect(summary).toBeDefined();
    expect(summary!.questionCount).toBe(3);
    expect([...summary!.tags].sort()).toEqual(['新人訓練', '資安'].sort());
  });

  it('建立題庫與題目的必要欄位缺漏時回覆 400', async () => {
    const { client, csrfToken } = teacherSession!;

    // 名稱修剪後為空 → 400。
    await client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ name: '   ' })
      .expect(400);

    const created = await client
      .post('/question-sets')
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ name: '欄位驗證用題庫' })
      .expect(201);
    const questionSetId = created.body.questionSetId as string;

    // 題幹修剪後為空 → 400。
    await client
      .post(`/question-sets/${questionSetId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '   ',
        questionType: 'VOTE',
        options: [
          { optionText: '甲', isCorrect: false },
          { optionText: '乙', isCorrect: false },
        ],
      })
      .expect(400);

    // 單選需要恰好一個正解。
    await client
      .post(`/question-sets/${questionSetId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '兩個正解的單選題？',
        questionType: 'SINGLE_CHOICE',
        options: [
          { optionText: '甲', isCorrect: true },
          { optionText: '乙', isCorrect: true },
        ],
      })
      .expect(400);

    // 投票不得標記正解。
    await client
      .post(`/question-sets/${questionSetId}/questions`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({
        stem: '投票題不該有正解？',
        questionType: 'VOTE',
        options: [
          { optionText: '甲', isCorrect: true },
          { optionText: '乙', isCorrect: false },
        ],
      })
      .expect(400);

    // 驗證失敗不留下任何題目。
    const detail = await client
      .get(`/question-sets/${questionSetId}`)
      .expect(200);
    expect(detail.body.questions).toEqual([]);
    expect(detail.body.questionCount).toBe(0);
  });
});

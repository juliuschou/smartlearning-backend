#!/usr/bin/env node
'use strict';

/**
 * 對指定、已驗證的本機 disposable test DB run，建立「資訊安全基礎」題庫與三道題目，
 * 讓 UI 驗收時清單看得到資料。
 *
 * 與 teacher-test-account.cjs 相同的安全模型：
 *  - 先驗證 run 身分（容器、volume、loopback port、migration ledger），不檢查乾淨基線。
 *  - 只連到 smartlearning_test，並再次核對 current_database()。
 *  - owner 必須是該 run 內既有的 TEACHER 帳號；不改密碼、不改角色。
 *  - 所有寫入在同一個交易內完成；題庫名稱已存在時整批拒絕，不重複建立。
 *  - 提供撤銷指令，只刪除本工具建立的題庫（連同題目、選項）與其專屬標籤。
 */

const { Client } = require('pg');
const { isEmail } = require('class-validator');
const {
  assertTestTarget,
  loadTarget,
} = require('./assert-integration-ready.cjs');

const QUESTION_SET_NAME = '資訊安全基礎';
const QUESTION_SET_TOPIC = '資訊安全';
const QUESTION_SET_DESCRIPTION = '授課用基本概念題庫';
const QUESTION_SET_TAGS = ['新人訓練', '資安'];

const QUESTIONS = [
  {
    stem: '下列何者最適合作為主要帳號的登入密碼？',
    type: 'SINGLE_CHOICE',
    options: [
      { text: '12345678', correct: false },
      { text: '我的生日', correct: false },
      { text: 'P@ssw0rd!2026 這是一段長密碼', correct: true },
      { text: '與帳號名稱相同', correct: false },
    ],
  },
  {
    stem: '關於釣魚信件的特徵，下列哪些正確？（全對才答對）',
    type: 'MULTIPLE_CHOICE',
    options: [
      { text: '要求點擊不明連結', correct: true },
      { text: '提供官方客服專線且可回撥驗證', correct: false },
      { text: '要求提供帳號密碼', correct: true },
      { text: '使用公司內部正式公文格式', correct: false },
    ],
  },
  {
    stem: '你今天通勤主要使用什麼方式？',
    type: 'VOTE',
    options: [
      { text: '捷運', correct: false },
      { text: '公車', correct: false },
      { text: '開車/騎車', correct: false },
      { text: '步行', correct: false },
      { text: '其他', correct: false },
    ],
  },
];

function fail(message) {
  throw new Error(message);
}

function normalizeEmail(value) {
  const email = String(value || '').trim();
  if (email.length > 254 || !isEmail(email)) {
    fail('Email 格式無效（最多 254 個字元）。');
  }
  return email;
}

function makeClient(connectionString) {
  return new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
  });
}

async function findTeacherOwner(client, email) {
  const result = await client.query(
    `SELECT account.id, account.email
     FROM app.user_account AS account
     JOIN app.user_role AS assignment ON assignment.user_account_id = account.id
     JOIN app.role AS role ON role.id = assignment.role_id
     WHERE lower(account.email) = lower($1)
       AND role.role_code = 'TEACHER'
       AND account.status = 'ACTIVE'::app.user_status_e`,
    [email],
  );
  if (result.rowCount !== 1) {
    fail(
      '找不到符合的 ACTIVE TEACHER 帳號；請先確認 Email 或先建立 UI 測試帳號。',
    );
  }
  return result.rows[0];
}

async function findTeacherPermissions(client, ownerId) {
  const result = await client.query(
    `SELECT DISTINCT permission.permission_code AS code
     FROM app.user_role AS assignment
     JOIN app.role_permission AS role_permission ON role_permission.role_id = assignment.role_id
     JOIN app.permission AS permission ON permission.id = role_permission.permission_id
     WHERE assignment.user_account_id = $1::uuid
       AND permission.permission_code IN ('M05_READ', 'M05_WRITE')`,
    [ownerId],
  );
  const codes = result.rows.map(({ code }) => code);
  if (!codes.includes('M05_READ') || !codes.includes('M05_WRITE')) {
    fail('此帳號的角色不具備 M05_READ／M05_WRITE；UI 將看不到題庫。');
  }
}

async function seedQuestionSet({ client, ownerEmail }) {
  const owner = await findTeacherOwner(client, ownerEmail);
  await findTeacherPermissions(client, owner.id);

  await client.query('BEGIN');
  try {
    // 名稱已存在就整批拒絕，避免 UI 出現兩份同名題庫。
    const existing = await client.query(
      `SELECT id FROM app.question_set
       WHERE owner_user_id = $1::uuid AND lower(trim(name)) = lower(trim($2))
       FOR UPDATE`,
      [owner.id, QUESTION_SET_NAME],
    );
    if (existing.rowCount !== 0) {
      fail(
        '此帳號已有同名題庫；未建立任何資料。請改用 revoke 後重建，或先手動改名。',
      );
    }

    const questionSet = await client.query(
      `INSERT INTO app.question_set (owner_user_id, name, topic, description)
       VALUES ($1::uuid, $2, $3, $4)
       RETURNING id::text AS id`,
      [
        owner.id,
        QUESTION_SET_NAME,
        QUESTION_SET_TOPIC,
        QUESTION_SET_DESCRIPTION,
      ],
    );
    const questionSetId = questionSet.rows[0].id;

    for (const [questionIndex, question] of QUESTIONS.entries()) {
      const createdQuestion = await client.query(
        `INSERT INTO app.question (question_set_id, stem, question_type, sort_order)
         VALUES ($1::uuid, $2, $3::app.question_type_e, $4)
         RETURNING id::text AS id`,
        [questionSetId, question.stem, question.type, questionIndex + 1],
      );
      const questionId = createdQuestion.rows[0].id;
      for (const [optionIndex, option] of question.options.entries()) {
        await client.query(
          `INSERT INTO app.question_option (question_id, option_text, is_correct, sort_order)
           VALUES ($1::uuid, $2, $3, $4)`,
          [questionId, option.text, option.correct, optionIndex + 1],
        );
      }
    }

    for (const tagName of QUESTION_SET_TAGS) {
      // 標籤在老師範圍內唯一（lower(trim(name))），沿用 M05 的 upsert 語意。
      const tag = await client.query(
        `INSERT INTO app.tag (owner_user_id, name)
         VALUES ($1::uuid, $2)
         ON CONFLICT (owner_user_id, lower(trim(name))) DO UPDATE
           SET name = app.tag.name
         RETURNING id::text AS id`,
        [owner.id, tagName],
      );
      await client.query(
        `INSERT INTO app.question_set_tag (question_set_id, tag_id)
         VALUES ($1::uuid, $2::uuid)`,
        [questionSetId, tag.rows[0].id],
      );
    }

    await client.query('COMMIT');
    return {
      questionSetId,
      ownerEmail: owner.email,
      questionCount: QUESTIONS.length,
      tags: QUESTION_SET_TAGS,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function revokeQuestionSet({ client, ownerEmail, questionSetId }) {
  const owner = await findTeacherOwner(client, ownerEmail);
  await client.query('BEGIN');
  try {
    const target = await client.query(
      `SELECT id::text AS id
       FROM app.question_set
       WHERE id = $1::uuid
         AND owner_user_id = $2::uuid
         AND lower(trim(name)) = lower(trim($3))
       FOR UPDATE`,
      [questionSetId, owner.id, QUESTION_SET_NAME],
    );
    if (target.rowCount !== 1) {
      fail('找不到此帳號名下符合名稱的題庫；未修改任何資料。');
    }
    // question／question_option／question_set_tag 由 FK 級聯刪除。
    await client.query('DELETE FROM app.question_set WHERE id = $1::uuid', [
      questionSetId,
    ]);
    // 只清掉本工具建立、且已無任何題庫引用的標籤。
    for (const tagName of QUESTION_SET_TAGS) {
      await client.query(
        `DELETE FROM app.tag AS tag
         WHERE tag.owner_user_id = $1::uuid
           AND lower(trim(tag.name)) = lower(trim($2))
           AND NOT EXISTS (
             SELECT 1 FROM app.question_set_tag AS link WHERE link.tag_id = tag.id
           )`,
        [owner.id, tagName],
      );
    }
    await client.query('COMMIT');
    return { questionSetId, ownerEmail: owner.email, deleted: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function withTarget(runId, operation) {
  await assertTestTarget(runId);
  const { databaseUrl } = loadTarget(runId);
  const client = makeClient(databaseUrl);
  await client.connect();
  try {
    const identity = await client.query('SELECT current_database() AS db');
    if (identity.rows[0].db !== 'smartlearning_test') {
      fail('目前連線資料庫身分不符；拒絕操作。');
    }
    return await operation(client);
  } finally {
    await client.end();
  }
}

function usage() {
  return [
    '用法：',
    '  node tools/test-db/seed-question-set.cjs create <run-id> <owner-email>',
    '  node tools/test-db/seed-question-set.cjs revoke <run-id> <owner-email> <question-set-id>',
  ].join('\n');
}

async function main() {
  const [action, runId, ownerEmail, questionSetId] = process.argv.slice(2);
  if (action === '--help' || action === 'help') {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (!['create', 'revoke'].includes(action) || !runId || !ownerEmail) {
    fail(`需要指定 create 或 revoke、run ID 與 owner Email。\n${usage()}`);
  }
  if (action === 'create') {
    const result = await withTarget(runId, (client) =>
      seedQuestionSet({ client, ownerEmail: normalizeEmail(ownerEmail) }),
    );
    process.stdout.write(
      `已建立題庫「${QUESTION_SET_NAME}」：${result.questionSetId}\n` +
        `  owner=${result.ownerEmail} questions=${result.questionCount} tags=${result.tags.join('、')}\n` +
        '請在 UI 重新載入題庫清單。\n',
    );
    return;
  }
  if (!questionSetId) fail(`revoke 需要 question-set-id。\n${usage()}`);
  const result = await withTarget(runId, (client) =>
    revokeQuestionSet({
      client,
      ownerEmail: normalizeEmail(ownerEmail),
      questionSetId,
    }),
  );
  process.stdout.write(
    `已刪除題庫 ${result.questionSetId}（owner=${result.ownerEmail}）及其題目、選項與專屬標籤。\n`,
  );
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error?.message || '操作失敗。'}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  QUESTION_SET_NAME,
  QUESTION_SET_TAGS,
  QUESTIONS,
  normalizeEmail,
  seedQuestionSet,
  revokeQuestionSet,
};

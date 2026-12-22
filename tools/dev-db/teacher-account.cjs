#!/usr/bin/env node
'use strict';

// 在「開發」資料庫建立一組可直接登入 UI 的本機老師帳號。
// 與 tools/test-db/teacher-test-account.cjs 的差異：
//   - 目標是 .env.development / smartlearning_dev，不走 disposable test run。
//   - 帳密由命令列參數提供，供畫面操作測試使用（非機密、本機專用）。
// 安全邊界：
//   - 只連 .env.development 的 DATABASE_URL，且必須是 loopback 上的 smartlearning_dev。
//   - 只新增，不覆蓋：Email 或帳號名稱已存在時整批拒絕，未修改既有資料。
//   - 角色只查詢 migration 種入的 TEACHER，不建立、不刪除角色。

const fs = require('node:fs');
const path = require('node:path');
const argon2 = require('argon2');
const { Client } = require('pg');
const { isEmail } = require('class-validator');

const root = path.resolve(__dirname, '../..');
const databaseName = 'smartlearning_dev';

// 與 src/auth/login.dto.ts 的密碼政策一致：>= 8 個 Unicode 字元、<= 1024 UTF-8 bytes。
const PASSWORD_MIN_CODE_POINTS = 8;
const PASSWORD_MAX_UTF8_BYTES = 1024;

function fail(message) {
  throw new Error(message);
}

function normalizeEmail(value) {
  const email = String(value || '').trim();
  if (email.length > 254 || !isEmail(email)) fail('Email 格式無效（最多 254 個字元）。');
  return email;
}

function validateName(value) {
  const name = String(value || '').trim();
  const length = [...name].length;
  if (length < 1 || length > 100) fail('姓名需為 1–100 個字元。');
  return name;
}

function validatePassword(value) {
  if (
    typeof value !== 'string' ||
    [...value].length < PASSWORD_MIN_CODE_POINTS ||
    Buffer.byteLength(value, 'utf8') > PASSWORD_MAX_UTF8_BYTES
  ) {
    fail(
      `密碼需至少 ${PASSWORD_MIN_CODE_POINTS} 個 Unicode 字元，且 UTF-8 長度不可超過 ${PASSWORD_MAX_UTF8_BYTES} bytes；登入 API 會拒絕過短的密碼。`,
    );
  }
  return value;
}

function accountNameFor(email) {
  // 固定前綴，方便在開發資料庫中辨識與日後清理；不含密碼或個資。
  const base = String(email).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `teacher-local-${base}`.slice(0, 40);
}

function loadDevTarget(env = process.env) {
  if (env.NODE_ENV === 'test') fail('目前 NODE_ENV=test；開發帳號佈建請在開發環境執行。');
  const envFile = path.join(root, '.env.development');
  if (!fs.existsSync(envFile)) fail('缺少 .env.development；拒絕猜測資料庫目標。');

  // 只讀取需要的鍵，不把整個檔案倒進 process.env。
  const dotenv = require('dotenv');
  const config = dotenv.parse(fs.readFileSync(envFile));
  if (!config.DATABASE_URL) fail('.env.development 缺少 DATABASE_URL。');

  let url;
  try {
    url = new URL(config.DATABASE_URL);
  } catch {
    fail('.env.development 的 DATABASE_URL 格式無效。');
  }
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.pathname.replace(/^\//, '') !== databaseName ||
    Number(url.port || 5432) !== Number(config.DB_PORT || 5432)
  ) {
    fail(`DATABASE_URL 未指向本機 ${databaseName}；拒絕在非預期資料庫建立帳號。`);
  }
  return { databaseUrl: config.DATABASE_URL, expectedPort: Number(url.port || 5432) };
}

function makeClient(connectionString) {
  return new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
  });
}

async function provisionAccount({ email, name, password, client, hashPassword = argon2.hash }) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedName = validateName(name);
  const validatedPassword = validatePassword(password);
  const accountName = accountNameFor(normalizedEmail);
  const passwordHash = await hashPassword(validatedPassword);
  if (passwordHash === validatedPassword) fail('密碼雜湊失敗。');

  await client.query('BEGIN');
  try {
    const role = await client.query(
      `SELECT id, name, is_system_reserved, status
       FROM app.role WHERE role_code = 'TEACHER' FOR SHARE`,
    );
    const teacherRole = role.rows[0];
    if (
      !teacherRole ||
      teacherRole.name !== '老師' ||
      teacherRole.is_system_reserved !== true ||
      teacherRole.status !== 'ENABLED'
    ) {
      fail('資料庫中的 TEACHER 角色不存在或內容不符；停止建立帳號。');
    }

    // 先以明確條件檢查衝突，避免覆蓋既有帳號；真正防併發仍靠資料庫唯一約束。
    const conflict = await client.query(
      `SELECT 1 FROM app.user_account
       WHERE lower(email) = lower($1) OR account_name = $2
       LIMIT 1`,
      [normalizedEmail, accountName],
    );
    if (conflict.rowCount) fail('相同 Email 或帳號名稱已存在；未修改任何既有帳號。');

    const created = await client.query(
      `INSERT INTO app.user_account (email, email_verified, password_hash, name, account_name, status)
       VALUES ($1, TRUE, $2, $3, $4, 'ACTIVE'::app.user_status_e)
       RETURNING id, email, account_name, status`,
      [normalizedEmail, passwordHash, normalizedName, accountName],
    );
    const account = created.rows[0];
    await client.query(
      'INSERT INTO app.user_role (user_account_id, role_id) VALUES ($1::uuid, $2::uuid)',
      [account.id, teacherRole.id],
    );
    await client.query('COMMIT');
    return { ...account, roleCode: 'TEACHER' };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error?.code === '23505') fail('Email 或帳號名稱已存在；未修改任何既有帳號。');
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const read = (flag) => {
    const index = args.indexOf(flag);
    return index === -1 ? undefined : args[index + 1];
  };
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      '用法：node tools/dev-db/teacher-account.cjs --email <email> --password <password> [--name <name>]\n' +
        '在開發資料庫 smartlearning_dev 建立可直接登入 UI 的 TEACHER 帳號（只新增，不覆蓋）。\n',
    );
    return;
  }

  const email = read('--email');
  const password = read('--password');
  const name = read('--name') ?? 'UI 測試老師';
  if (!email || !password) fail('需要 --email 與 --password；請見 --help。');

  const target = loadDevTarget();
  const client = makeClient(target.databaseUrl);
  await client.connect();
  try {
    const identity = await client.query('SELECT current_database() AS db');
    if (identity.rows[0].db !== databaseName) {
      fail('目前連線資料庫身分不符；拒絕操作。');
    }
    const account = await provisionAccount({ email, name, password, client });
    process.stdout.write(
      `已在開發資料庫建立登入帳號：${account.email}（角色 ${account.roleCode}，狀態 ${account.status}）。\n`,
    );
    process.stdout.write('請用這組 Email／密碼登入 http://localhost:3001/login 進行畫面測試。\n');
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error?.message || '操作失敗。'}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  accountNameFor,
  normalizeEmail,
  validateName,
  validatePassword,
  loadDevTarget,
  provisionAccount,
};

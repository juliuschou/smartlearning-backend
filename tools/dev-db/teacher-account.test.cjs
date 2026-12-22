'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  accountNameFor,
  normalizeEmail,
  validateName,
  validatePassword,
  provisionAccount,
} = require('./teacher-account.cjs');

function fakeClient(handler) {
  const calls = [];
  return {
    calls,
    async query(sql, values) {
      calls.push({ sql: String(sql), values });
      if (['BEGIN', 'ROLLBACK', 'COMMIT'].includes(String(sql))) {
        return { rowCount: 0, rows: [] };
      }
      return handler(String(sql), values, calls.length - 1);
    },
  };
}

test('rejects passwords the login API would reject', () => {
  assert.equal(validatePassword('xyzxyz12'), 'xyzxyz12');
  assert.throws(() => validatePassword('xyz'), /至少 8/);
  assert.throws(() => validatePassword('a'.repeat(1025)), /1024/);
  assert.throws(() => validatePassword(undefined), /至少 8/);
});

test('normalizes email and name but rejects invalid values', () => {
  assert.equal(normalizeEmail('  xyz@gmail.com '), 'xyz@gmail.com');
  assert.throws(() => normalizeEmail('not-an-email'), /Email/);
  assert.equal(validateName(' UI 測試老師 '), 'UI 測試老師');
  assert.throws(() => validateName('   '), /姓名/);
});

test('derives a recognizable, non-secret account name from the email', () => {
  assert.equal(accountNameFor('xyz@gmail.com'), 'teacher-local-xyz-gmail-com');
  assert.equal(accountNameFor('XYZ@Gmail.com'), accountNameFor('xyz@gmail.com'));
  assert.ok(accountNameFor('a'.repeat(200) + '@example.test').length <= 40);
});

test('creates an ACTIVE verified TEACHER account inside one transaction', async () => {
  const client = fakeClient((sql, values) => {
    if (sql.startsWith('SELECT id, name')) {
      return {
        rowCount: 1,
        rows: [{ id: 'role-1', name: '老師', is_system_reserved: true, status: 'ENABLED' }],
      };
    }
    if (sql.includes('SELECT 1 FROM app.user_account')) return { rowCount: 0, rows: [] };
    if (sql.startsWith('INSERT INTO app.user_account')) {
      return {
        rowCount: 1,
        rows: [{ id: 'account-1', email: values[0], account_name: values[3], status: 'ACTIVE' }],
      };
    }
    if (sql.startsWith('INSERT INTO app.user_role')) return { rowCount: 1, rows: [] };
    throw new Error(`unexpected SQL: ${sql}`);
  });

  const result = await provisionAccount({
    email: 'xyz@gmail.com',
    name: 'UI 測試老師',
    password: 'xyzxyz12',
    client,
    hashPassword: async () => '$argon2id$fake-hash',
  });

  assert.equal(result.roleCode, 'TEACHER');
  const insert = client.calls.find((call) => call.sql.startsWith('INSERT INTO app.user_account'));
  assert.equal(insert.values[0], 'xyz@gmail.com');
  assert.equal(insert.values[1], '$argon2id$fake-hash', 'must store a hash, never the password');
  assert.ok(!insert.values.includes('xyzxyz12'));
  assert.deepEqual(
    client.calls.map((call) => call.sql.split(/\s+/).slice(0, 2).join(' ')),
    ['BEGIN', 'SELECT id,', 'SELECT 1', 'INSERT INTO', 'INSERT INTO', 'COMMIT'],
  );
});

test('refuses to overwrite an existing email or account name', async () => {
  const client = fakeClient((sql) => {
    if (sql.startsWith('SELECT id, name')) {
      return {
        rowCount: 1,
        rows: [{ id: 'role-1', name: '老師', is_system_reserved: true, status: 'ENABLED' }],
      };
    }
    if (sql.includes('SELECT 1 FROM app.user_account')) return { rowCount: 1, rows: [{ '?column?': 1 }] };
    throw new Error(`unexpected SQL: ${sql}`);
  });

  await assert.rejects(
    provisionAccount({ email: 'xyz@gmail.com', name: 'UI 測試老師', password: 'xyzxyz12', client }),
    /已存在/,
  );
  assert.ok(client.calls.some((call) => call.sql === 'ROLLBACK'));
  assert.ok(!client.calls.some((call) => call.sql.startsWith('INSERT INTO app.user_account')));
});

test('refuses to create an account when the TEACHER role is missing', async () => {
  const client = fakeClient(() => ({ rowCount: 0, rows: [] }));

  await assert.rejects(
    provisionAccount({ email: 'xyz@gmail.com', name: 'UI 測試老師', password: 'xyzxyz12', client }),
    /TEACHER 角色/,
  );
  assert.ok(!client.calls.some((call) => call.sql.startsWith('INSERT INTO app.user_account')));
});

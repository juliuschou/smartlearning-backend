'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  QUESTION_SET_NAME,
  QUESTION_SET_TAGS,
  QUESTIONS,
  normalizeEmail,
} = require('./seed-question-set.cjs');

test('seed question set metadata is complete and non-blank', () => {
  assert.equal(QUESTION_SET_NAME.trim(), QUESTION_SET_NAME);
  assert.ok(QUESTION_SET_NAME.length > 0);
  assert.deepEqual(QUESTION_SET_TAGS, ['新人訓練', '資安']);
  for (const tag of QUESTION_SET_TAGS) {
    assert.equal(tag.trim(), tag);
    assert.ok(tag.length > 0);
  }
});

test('seed questions satisfy the M05 question type rules', () => {
  const types = QUESTIONS.map(({ type }) => type);
  assert.deepEqual(types, ['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'VOTE']);

  const seenStems = new Set();
  for (const question of QUESTIONS) {
    const stem = question.stem.trim();
    assert.ok(stem.length > 0, 'stem must not be blank');
    assert.ok(!seenStems.has(stem.toLowerCase()), 'stems must be unique');
    seenStems.add(stem.toLowerCase());

    assert.ok(
      question.options.length >= 2,
      'option questions need >= 2 options',
    );
    const seenOptions = new Set();
    for (const option of question.options) {
      const text = option.text.trim();
      assert.ok(text.length > 0, 'option text must not be blank');
      assert.ok(
        !seenOptions.has(text.toLowerCase()),
        'options must not repeat',
      );
      seenOptions.add(text.toLowerCase());
      assert.equal(typeof option.correct, 'boolean');
    }

    const correctCount = question.options.filter(
      ({ correct }) => correct,
    ).length;
    if (question.type === 'SINGLE_CHOICE') assert.equal(correctCount, 1);
    if (question.type === 'MULTIPLE_CHOICE') assert.ok(correctCount >= 1);
    if (question.type === 'VOTE') assert.equal(correctCount, 0);
  }
});

test('seed rejects malformed owner emails', () => {
  assert.equal(normalizeEmail(' xyz@gmail.com '), 'xyz@gmail.com');
  assert.throws(() => normalizeEmail('not-an-email'), /Email/);
  assert.throws(() => normalizeEmail(''), /Email/);
});

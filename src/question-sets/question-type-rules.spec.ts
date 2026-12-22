import {
  QuestionTypeRuleViolationError,
  validateQuestionInput,
} from './question-type-rules';

const singleChoice = (overrides: Record<string, unknown> = {}) => ({
  stem: '下列何者正確？',
  questionType: 'SINGLE_CHOICE',
  options: [
    { optionText: '甲', isCorrect: true },
    { optionText: '乙', isCorrect: false },
  ],
  ...overrides,
});

describe('validateQuestionInput', () => {
  it('accepts a valid single-choice question', () => {
    const result = validateQuestionInput(singleChoice());
    expect(result.stem).toBe('下列何者正確？');
    expect(result.options).toHaveLength(2);
  });

  it('rejects blank stem', () => {
    expect(() => validateQuestionInput(singleChoice({ stem: '   ' }))).toThrow(
      QuestionTypeRuleViolationError,
    );
  });

  it('requires exactly one correct option for single-choice', () => {
    expect(() =>
      validateQuestionInput(
        singleChoice({
          options: [
            { optionText: '甲', isCorrect: false },
            { optionText: '乙', isCorrect: false },
          ],
        }),
      ),
    ).toThrow(QuestionTypeRuleViolationError);
    expect(() =>
      validateQuestionInput(
        singleChoice({
          options: [
            { optionText: '甲', isCorrect: true },
            { optionText: '乙', isCorrect: true },
          ],
        }),
      ),
    ).toThrow(QuestionTypeRuleViolationError);
  });

  it('requires at least two options for choice and vote questions', () => {
    expect(() =>
      validateQuestionInput(
        singleChoice({ options: [{ optionText: '甲', isCorrect: true }] }),
      ),
    ).toThrow(QuestionTypeRuleViolationError);
    expect(() =>
      validateQuestionInput({
        stem: '意見？',
        questionType: 'VOTE',
        options: [{ optionText: '捷運', isCorrect: false }],
      }),
    ).toThrow(QuestionTypeRuleViolationError);
  });

  it('requires at least one correct option for multiple-choice', () => {
    const violation = () =>
      validateQuestionInput({
        stem: '哪些正確？',
        questionType: 'MULTIPLE_CHOICE',
        options: [
          { optionText: '甲', isCorrect: false },
          { optionText: '乙', isCorrect: false },
        ],
      });
    expect(violation).toThrow(QuestionTypeRuleViolationError);
    // 多選允許一個以上正確答案
    expect(() =>
      validateQuestionInput({
        stem: '哪些正確？',
        questionType: 'MULTIPLE_CHOICE',
        options: [
          { optionText: '甲', isCorrect: true },
          { optionText: '乙', isCorrect: true },
        ],
      }),
    ).not.toThrow();
  });

  it('accepts vote options without a correct answer and rejects open-text options', () => {
    const vote = validateQuestionInput({
      stem: '意見？',
      questionType: 'VOTE',
      options: [
        { optionText: '捷運', isCorrect: false },
        { optionText: '公車', isCorrect: false },
      ],
    });
    expect(vote.options).toEqual([
      { optionText: '捷運', isCorrect: false },
      { optionText: '公車', isCorrect: false },
    ]);
    expect(() =>
      validateQuestionInput({
        stem: '意見？',
        questionType: 'VOTE',
        options: [
          { optionText: '捷運', isCorrect: true },
          { optionText: '公車', isCorrect: false },
        ],
      }),
    ).toThrow(QuestionTypeRuleViolationError);
    expect(() =>
      validateQuestionInput({
        stem: '想法？',
        questionType: 'OPEN_TEXT',
        options: [],
      }),
    ).not.toThrow();
    expect(() =>
      validateQuestionInput({
        stem: '想法？',
        questionType: 'OPEN_TEXT',
        options: [{ optionText: '甲', isCorrect: false }],
      }),
    ).toThrow(QuestionTypeRuleViolationError);
  });

  it('rejects duplicate options after trimming, case-insensitive', () => {
    expect(() =>
      validateQuestionInput(
        singleChoice({
          options: [
            { optionText: '甲', isCorrect: true },
            { optionText: ' 甲 ', isCorrect: false },
          ],
        }),
      ),
    ).toThrow(QuestionTypeRuleViolationError);
    expect(() =>
      validateQuestionInput(
        singleChoice({
          options: [
            { optionText: 'abc', isCorrect: true },
            { optionText: 'ABC', isCorrect: false },
          ],
        }),
      ),
    ).toThrow(QuestionTypeRuleViolationError);
    expect(() =>
      validateQuestionInput({
        stem: '意見？',
        questionType: 'VOTE',
        options: [
          { optionText: '捷運', isCorrect: false },
          { optionText: ' 捷運 ', isCorrect: false },
        ],
      }),
    ).toThrow(QuestionTypeRuleViolationError);
  });

  it('rejects blank options', () => {
    expect(() =>
      validateQuestionInput(
        singleChoice({
          options: [
            { optionText: '  ', isCorrect: true },
            { optionText: '乙', isCorrect: false },
          ],
        }),
      ),
    ).toThrow(QuestionTypeRuleViolationError);
  });
});

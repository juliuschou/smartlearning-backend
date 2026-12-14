import { BadRequestException } from '@nestjs/common';

/** 題型規則（D03）：儲存前以純函式驗證；資料庫唯一索引與 CHECK 為後盾。 */
export class QuestionTypeRuleViolationError extends BadRequestException {
  constructor(public readonly violations: string[]) {
    super({
      code: 'M05_QUESTION_TYPE_RULE_VIOLATION',
      message:
        'Question content violates the rules of the selected question type.',
    });
  }
}

export interface RawQuestionOptionInput {
  optionText: string;
  isCorrect: boolean;
}

export interface RawQuestionInput {
  stem: string;
  questionType: string;
  options: RawQuestionOptionInput[];
}

const OPTION_QUESTION_TYPES = new Set([
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
  'VOTE',
]);

export const CHOICE_QUESTION_TYPES = new Set([
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
]);

/**
 * 驗證題目輸入是否符合其題型規則；輸入應已依 DTO 完成首尾空白修剪。
 * 回傳正規化後的選項清單（去重複、依正解規則核對 isCorrect）。
 */
export function validateQuestionInput(input: RawQuestionInput): {
  stem: string;
  questionType: string;
  options: RawQuestionOptionInput[];
} {
  const violations: string[] = [];
  const stem = input.stem.trim();
  if (stem === '') {
    violations.push('stem must not be blank after trimming.');
  }

  const choiceQuestion = CHOICE_QUESTION_TYPES.has(input.questionType);
  const hasOptions = OPTION_QUESTION_TYPES.has(input.questionType);
  const options = input.options.map((option) => ({
    optionText: option.optionText.trim(),
    isCorrect: option.isCorrect,
  }));

  if (hasOptions) {
    if (options.length < 2) {
      violations.push(
        `${input.questionType} requires at least 2 non-blank options.`,
      );
    }
    if (choiceQuestion) {
      const correctCount = options.filter((option) => option.isCorrect).length;
      if (input.questionType === 'SINGLE_CHOICE' && correctCount !== 1) {
        violations.push('SINGLE_CHOICE requires exactly one correct option.');
      }
      if (input.questionType === 'MULTIPLE_CHOICE' && correctCount < 1) {
        violations.push(
          'MULTIPLE_CHOICE requires at least one correct option.',
        );
      }
    } else if (options.some((option) => option.isCorrect)) {
      violations.push('VOTE does not accept correct options.');
    }
  } else if (options.length > 0) {
    violations.push(`${input.questionType} does not accept options.`);
  }

  const seen = new Set<string>();
  for (const option of options) {
    if (option.optionText === '') {
      violations.push('options must not be blank after trimming.');
      continue;
    }
    const key = option.optionText.toLowerCase();
    if (seen.has(key)) {
      violations.push('options must not repeat within the same question.');
    }
    seen.add(key);
  }

  if (violations.length > 0) {
    throw new QuestionTypeRuleViolationError(violations);
  }

  return { stem, questionType: input.questionType, options };
}

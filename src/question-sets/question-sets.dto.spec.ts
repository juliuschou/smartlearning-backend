import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QuestionPayloadDto, QuestionOptionDto } from './question.dto';
import {
  QuestionSetQueryDto,
  ReplaceQuestionSetTagsDto,
} from './question-set-query.dto';
import { CreateQuestionSetDto } from './create-question-set.dto';
import { UpdateQuestionSetDto } from './update-question-set.dto';

async function validatedOf<T extends object>(
  dto: new () => T,
  body: unknown,
): Promise<T> {
  const instance = plainToInstance(dto, body);
  return instance;
}

function flatten(issues: Array<{ constraints?: Record<string, string> }>) {
  return issues.flatMap((issue) => Object.values(issue.constraints ?? {}));
}

describe('CreateQuestionSetDto', () => {
  it('trims name and treats blank optional fields as unset', async () => {
    const dto = await validatedOf(CreateQuestionSetDto, {
      name: '  代數基礎  ',
      topic: '   ',
      description: '',
    });
    expect(dto.name).toBe('代數基礎');
    expect(dto.topic).toBeUndefined();
    expect(dto.description).toBeUndefined();
    expect(flatten(await validate(dto))).toEqual([]);
  });

  it('rejects blank required name', async () => {
    const dto = await validatedOf(CreateQuestionSetDto, { name: '   ' });
    expect(dto.name).toBe('');
    expect(flatten(await validate(dto)).length).toBeGreaterThan(0);
  });
});

describe('UpdateQuestionSetDto', () => {
  it('converts blank optional text to null for clearing', async () => {
    const dto = await validatedOf(UpdateQuestionSetDto, {
      name: '  新名稱 ',
      topic: '  ',
      description: null,
    });
    expect(dto.name).toBe('新名稱');
    expect(dto.topic).toBeNull();
    expect(flatten(await validate(dto))).toEqual([]);
  });
});

describe('QuestionPayloadDto', () => {
  it('trims stem and option text', async () => {
    const dto = await validatedOf(QuestionPayloadDto, {
      stem: '  下列何者正確？  ',
      questionType: 'SINGLE_CHOICE',
      options: [
        { optionText: '  甲  ', isCorrect: true },
        { optionText: '乙', isCorrect: false },
      ],
    });
    expect(dto.stem).toBe('下列何者正確？');
    expect((dto.options[0] as QuestionOptionDto).optionText).toBe('甲');
    expect(flatten(await validate(dto))).toEqual([]);
  });

  it('rejects empty stem and unknown question type', async () => {
    const dto = await validatedOf(QuestionPayloadDto, {
      stem: '',
      questionType: 'FREE_FORM',
      options: [],
    });
    expect(flatten(await validate(dto)).length).toBeGreaterThan(0);
  });
});

describe('ReplaceQuestionSetTagsDto', () => {
  it('trims and drops blank tag entries', async () => {
    const dto = await validatedOf(ReplaceQuestionSetTagsDto, {
      tags: ['  幾何  ', '   ', '代數'],
    });
    expect(dto.tags).toEqual(['幾何', '代數']);
    expect(flatten(await validate(dto))).toEqual([]);
  });

  it('rejects empty tag collection', async () => {
    const dto = await validatedOf(ReplaceQuestionSetTagsDto, { tags: [] });
    expect(flatten(await validate(dto)).length).toBeGreaterThan(0);
  });
});

describe('QuestionSetQueryDto', () => {
  it('applies documented pagination defaults and limits', async () => {
    const dto = await validatedOf(QuestionSetQueryDto, {});
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(20);
    expect(dto.sortBy).toBe('updatedAt');
    expect(dto.sortDirection).toBe('desc');
    expect(flatten(await validate(dto))).toEqual([]);
  });

  it('rejects limit above 100 and invalid sort field', async () => {
    const dto = await validatedOf(QuestionSetQueryDto, {
      limit: 101,
      sortBy: 'stem',
    });
    expect(flatten(await validate(dto)).length).toBeGreaterThan(0);
  });

  it('accepts explicit deleted flag', async () => {
    const dto = await validatedOf(QuestionSetQueryDto, { deleted: 'true' });
    expect(dto.deleted).toBe('true');
    expect(flatten(await validate(dto))).toEqual([]);
  });
});

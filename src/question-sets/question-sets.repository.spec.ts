import { Test } from '@nestjs/testing';
import { PrismaService } from '../database/prisma.service';
import { QuestionSetNotFoundError } from './question-set.errors';
import { QuestionSetsRepository } from './question-sets.repository';
import { QuestionSetQueryDto } from './question-set-query.dto';

describe('QuestionSetsRepository', () => {
  const ownerId = 'owner-0000-0000-0000-000000000001';
  const setId = 'set-00000000-0000-0000-0000-000000000001';

  let rawCalls: Array<{ text: string }>;
  let repository: QuestionSetsRepository;
  let client: {
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
    question_set: {
      create: jest.Mock;
      updateMany: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
    };
    question: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
    };
    question_option: { create: jest.Mock; deleteMany: jest.Mock };
    question_set_tag: {
      findMany: jest.Mock;
      deleteMany: jest.Mock;
      create: jest.Mock;
    };
    tag: { findFirst: jest.Mock };
  };

  beforeEach(async () => {
    rawCalls = [];
    client = {
      $queryRaw: jest.fn().mockImplementation((query: { text?: string }) => {
        const text =
          (query as { text?: string })?.text ??
          (Array.isArray(query)
            ? ((query[0] as { text?: string })?.text ?? '')
            : '');
        rawCalls.push({ text: String(text) });
        return Promise.resolve([]);
      }),
      $transaction: jest.fn(
        async (callback: (tx: unknown) => Promise<unknown>) => callback(client),
      ),
      question_set: {
        create: jest.fn().mockResolvedValue({ id: setId }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue({ id: setId }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      question: {
        findFirst: jest.fn().mockResolvedValue({ id: 'q1', sort_order: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'q1' }),
        update: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
      },
      question_option: {
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({}),
      },
      question_set_tag: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({}),
      },
      tag: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        QuestionSetsRepository,
        {
          provide: PrismaService,
          useValue: { client: client as unknown as PrismaService['client'] },
        },
      ],
    }).compile();
    repository = module.get(QuestionSetsRepository);
  });

  it('scopes list queries to the caller ownership and visibility', async () => {
    let callIndex = 0;
    client.$queryRaw.mockImplementation((query: { text?: string }) => {
      const text =
        (query as { text?: string })?.text ??
        (Array.isArray(query)
          ? ((query[0] as { text?: string })?.text ?? '')
          : '');
      rawCalls.push({ text: String(text) });
      const rows = callIndex === 1 ? [{ total: 0n }] : [];
      callIndex += 1;
      return Promise.resolve(rows);
    });
    const query = new QuestionSetQueryDto();
    query.search = '代數';
    await repository.listQuestionSets(ownerId, query);
    const pageText = JSON.stringify(rawCalls[0].text);
    expect(pageText).toContain('owner_user_id');
    expect(pageText).toContain('ILIKE');
    // 交易內同時查頁與總數
    expect(rawCalls).toHaveLength(2);
  });

  it('scopes detail queries with owner_user_id', async () => {
    await repository.findQuestionSetDetail(ownerId, setId);
    const text = JSON.stringify(rawCalls[0].text);
    expect(text).toContain('owner_user_id');
    expect(text.toLowerCase()).toContain('question_set.owner_user_id');
  });

  it('throws QuestionSetNotFoundError when copy source is out of scope', async () => {
    client.question_set.findFirst.mockResolvedValue(null);
    await expect(
      repository.copyQuestionSet(ownerId, setId, 'name'),
    ).rejects.toThrow(QuestionSetNotFoundError);
  });

  it('throws QuestionSetNotFoundError when replacing tags out of scope', async () => {
    client.question_set.findFirst.mockResolvedValue(null);
    await expect(
      repository.replaceQuestionSetTags(ownerId, setId, ['tag']),
    ).rejects.toThrow(QuestionSetNotFoundError);
  });

  describe('buildCopyName', () => {
    it('appends （副本） when the name is free', async () => {
      client.$queryRaw.mockResolvedValue([]);
      await expect(repository.buildCopyName(ownerId, '代數基礎')).resolves.toBe(
        '代數基礎（副本）',
      );
    });

    it('appends a sequence number when the generated name is taken', async () => {
      client.$queryRaw
        .mockResolvedValueOnce([
          { name: '代數基礎（副本）' },
          { name: '代數基礎（副本）2' },
        ])
        // second defensive path not exercised
        .mockResolvedValueOnce([]);
      await expect(repository.buildCopyName(ownerId, '代數基礎')).resolves.toBe(
        '代數基礎（副本）3',
      );
    });
  });
});

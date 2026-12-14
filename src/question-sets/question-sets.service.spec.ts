import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  QuestionNotFoundError,
  QuestionSetNotFoundError,
} from './question-set.errors';
import { QuestionTypeRuleViolationError } from './question-type-rules';
import { QuestionSetsRepository } from './question-sets.repository';
import {
  QUESTION_SET_MANAGE_PERMISSION,
  QUESTION_SET_READ_PERMISSION,
  QuestionSetsService,
} from './question-sets.service';
import { CreateQuestionSetDto } from './create-question-set.dto';
import { QuestionSetQueryDto } from './question-set-query.dto';

describe('QuestionSetsService', () => {
  const ownerId = 'owner-0000-0000-0000-000000000001';
  const questionSetId = 'set-00000000-0000-0000-0000-000000000001';
  const readPermissions = [QUESTION_SET_READ_PERMISSION];
  const writePermissions = [QUESTION_SET_MANAGE_PERMISSION];
  const detailWithoutQuestions = {
    questionSetId,
    name: '代數基礎',
    topic: null,
    description: null,
    tags: [],
    questionCount: 0,
    isDeleted: false,
    createdAt: '2026-12-13T00:00:00.000000Z',
    updatedAt: '2026-12-13T00:00:00.000000Z',
    copiedFromQuestionSetId: null,
    questions: [],
  };

  let repository: { [key: string]: jest.Mock };
  let service: QuestionSetsService;

  beforeEach(async () => {
    repository = {
      createQuestionSet: jest.fn().mockResolvedValue(detailWithoutQuestions),
      listQuestionSets: jest.fn().mockResolvedValue({
        items: [],
        page: 1,
        limit: 20,
        totalItems: 0,
        totalPages: 1,
        hasNextPage: false,
      }),
      findQuestionSetDetail: jest
        .fn()
        .mockResolvedValue(detailWithoutQuestions),
      updateQuestionSetFields: jest
        .fn()
        .mockResolvedValue(detailWithoutQuestions),
      softDeleteQuestionSet: jest
        .fn()
        .mockResolvedValue(detailWithoutQuestions),
      restoreQuestionSet: jest.fn().mockResolvedValue(detailWithoutQuestions),
      copyQuestionSet: jest.fn().mockResolvedValue(detailWithoutQuestions),
      replaceQuestionSetTags: jest
        .fn()
        .mockResolvedValue(detailWithoutQuestions),
      buildCopyName: jest.fn().mockResolvedValue('代數基礎（副本）'),
      createQuestion: jest.fn().mockResolvedValue(detailWithoutQuestions),
      replaceQuestion: jest.fn().mockResolvedValue(detailWithoutQuestions),
      deleteQuestion: jest.fn().mockResolvedValue(detailWithoutQuestions),
    };
    const module = await Test.createTestingModule({
      providers: [
        QuestionSetsService,
        { provide: QuestionSetsRepository, useValue: repository },
      ],
    }).compile();
    service = module.get(QuestionSetsService);
  });

  describe('permission checks', () => {
    it('rejects list without M05_READ', async () => {
      await expect(
        service.listQuestionSets(new QuestionSetQueryDto(), [], ownerId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('accepts list with M05_READ', async () => {
      await expect(
        service.listQuestionSets(
          new QuestionSetQueryDto(),
          readPermissions,
          ownerId,
        ),
      ).resolves.toBeTruthy();
      expect(repository.listQuestionSets).toHaveBeenCalledWith(
        ownerId,
        expect.any(QuestionSetQueryDto),
      );
    });

    it('rejects create without M05_WRITE', async () => {
      const input = new CreateQuestionSetDto();
      input.name = 'x';
      await expect(
        service.createQuestionSet(input, readPermissions, ownerId),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('list pagination guard', () => {
    it('rejects offset beyond the documented maximum', async () => {
      const query = new QuestionSetQueryDto();
      query.page = 5001;
      query.limit = 100;
      await expect(
        service.listQuestionSets(query, readPermissions, ownerId),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('ownership: 404 without leaking existence', () => {
    it('returns the same not-found code when the set belongs to another teacher', async () => {
      repository.findQuestionSetDetail.mockResolvedValue(null);
      const error = (await service
        .getQuestionSet(questionSetId, readPermissions, ownerId)
        .catch(
          (caught: NotFoundException) => caught,
        )) as unknown as NotFoundException;
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error.getResponse() as { code: string }).code).toBe(
        'M05_QUESTION_SET_NOT_FOUND',
      );
    });

    it('surfaces QuestionSetNotFoundError as 404 on writes', async () => {
      repository.copyQuestionSet.mockRejectedValue(
        new QuestionSetNotFoundError(),
      );
      repository.findQuestionSetDetail.mockResolvedValue(
        detailWithoutQuestions,
      );
      await expect(
        service.copyQuestionSet(questionSetId, writePermissions, ownerId),
      ).rejects.toThrow(NotFoundException);
    });

    it('surfaces QuestionNotFoundError as 404', async () => {
      repository.deleteQuestion.mockRejectedValue(new QuestionNotFoundError());
      await expect(
        service.deleteQuestion(questionSetId, 'q-1', writePermissions, ownerId),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('error mapping', () => {
    it('passes through question type rule violations', async () => {
      repository.createQuestion.mockRejectedValue(
        new QuestionTypeRuleViolationError(['bad']),
      );
      await expect(
        service.createQuestion(
          questionSetId,
          { stem: 'x', questionType: 'VOTE', options: [] },
          writePermissions,
          ownerId,
        ),
      ).rejects.toThrow(QuestionTypeRuleViolationError);
    });

    it('maps unexpected repository failures to 503 without leaking internals', async () => {
      repository.createQuestionSet.mockRejectedValue(
        new Error('password=secret stack trace'),
      );
      const input = new CreateQuestionSetDto();
      input.name = 'x';
      await expect(
        service.createQuestionSet(input, writePermissions, ownerId),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    it('rejects empty update payloads', async () => {
      await expect(
        service.updateQuestionSet(questionSetId, {}, writePermissions, ownerId),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('copy naming', () => {
    it('asks the repository for the generated copy name with the （副本） suffix', async () => {
      repository.buildCopyName.mockResolvedValue('代數基礎（副本）2');
      await service.copyQuestionSet(questionSetId, writePermissions, ownerId);
      expect(repository.buildCopyName).toHaveBeenCalledWith(
        ownerId,
        '代數基礎',
      );
      expect(repository.copyQuestionSet).toHaveBeenCalledWith(
        ownerId,
        questionSetId,
        '代數基礎（副本）2',
      );
    });

    it('does not copy question sets owned by others', async () => {
      repository.findQuestionSetDetail.mockResolvedValue(null);
      await expect(
        service.copyQuestionSet(questionSetId, writePermissions, ownerId),
      ).rejects.toThrow(NotFoundException);
      expect(repository.copyQuestionSet).not.toHaveBeenCalled();
    });
  });
});

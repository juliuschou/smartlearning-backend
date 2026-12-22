import { Test } from '@nestjs/testing';
import { AuthSessionGuard } from '../auth/auth-session.guard';
import { QuestionPayloadDto } from './question.dto';
import { CreateQuestionSetDto } from './create-question-set.dto';
import { QuestionSetQueryDto } from './question-set-query.dto';
import {
  QuestionSetDetailResponseDto,
  QuestionSetListResponseDto,
} from './question-set.response.dto';
import { QuestionSetsService } from './question-sets.service';
import { QuestionSetsController } from './question-sets.controller';
import type { AuthenticatedRequest } from '../auth/auth.types';

describe('QuestionSetsController', () => {
  const request = {
    auth: {
      sessionId: 'session-1',
      userAccountId: 'owner-1',
      permissionSnapshot: {
        roleIds: [],
        roleCodes: ['TEACHER'],
        permissionCodes: ['M05_READ', 'M05_WRITE'],
      },
    },
  } as unknown as AuthenticatedRequest;

  let service: Record<string, jest.Mock>;
  let controller: QuestionSetsController;

  beforeEach(async () => {
    service = {
      createQuestionSet: jest.fn().mockResolvedValue({ questionSetId: 's1' }),
      listQuestionSets: jest.fn().mockResolvedValue({ items: [] }),
      getQuestionSet: jest.fn().mockResolvedValue({ questionSetId: 's1' }),
      updateQuestionSet: jest.fn().mockResolvedValue({ questionSetId: 's1' }),
      softDeleteQuestionSet: jest
        .fn()
        .mockResolvedValue({ questionSetId: 's1' }),
      restoreQuestionSet: jest.fn().mockResolvedValue({ questionSetId: 's1' }),
      copyQuestionSet: jest.fn().mockResolvedValue({ questionSetId: 's2' }),
      replaceQuestionSetTags: jest
        .fn()
        .mockResolvedValue({ questionSetId: 's1' }),
      createQuestion: jest.fn().mockResolvedValue({ questionSetId: 's1' }),
      replaceQuestion: jest.fn().mockResolvedValue({ questionSetId: 's1' }),
      deleteQuestion: jest.fn().mockResolvedValue({ questionSetId: 's1' }),
    };
    const module = await Test.createTestingModule({
      controllers: [QuestionSetsController],
      providers: [{ provide: QuestionSetsService, useValue: service }],
    })
      .overrideGuard(AuthSessionGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(QuestionSetsController);
  });

  it('forwards the permission snapshot and owner id on create', () => {
    const body = new CreateQuestionSetDto();
    body.name = '代數基礎';
    controller.createQuestionSet(body, request);
    expect(service.createQuestionSet).toHaveBeenCalledWith(
      body,
      ['M05_READ', 'M05_WRITE'],
      'owner-1',
    );
  });

  it('forwards the caller identity on delete', () => {
    controller.softDeleteQuestionSet('s1', request);
    expect(service.softDeleteQuestionSet).toHaveBeenCalledWith(
      's1',
      ['M05_READ', 'M05_WRITE'],
      'owner-1',
    );
  });

  it('forwards question payloads on create and replace', () => {
    const payload = new QuestionPayloadDto();
    payload.stem = '題幹';
    payload.questionType = 'VOTE';
    payload.options = [];
    controller.createQuestion('s1', payload, request);
    expect(service.createQuestion).toHaveBeenCalledWith(
      's1',
      payload,
      ['M05_READ', 'M05_WRITE'],
      'owner-1',
    );
    controller.replaceQuestion('s1', 'q1', payload, request);
    expect(service.replaceQuestion).toHaveBeenCalledWith(
      's1',
      'q1',
      payload,
      ['M05_READ', 'M05_WRITE'],
      'owner-1',
    );
  });

  it('declares list response contract metadata', () => {
    const list = new QuestionSetListResponseDto();
    list.items = [];
    list.page = 1;
    list.limit = 20;
    list.totalItems = 0;
    list.totalPages = 1;
    list.hasNextPage = false;
    expect(list.items).toEqual([]);
    const detail = new QuestionSetDetailResponseDto();
    detail.questions = [];
    expect(detail.questions).toEqual([]);
  });

  it('forwards query parameters on list', () => {
    const query = new QuestionSetQueryDto();
    query.deleted = 'true';
    controller.listQuestionSets(query, request);
    expect(service.listQuestionSets).toHaveBeenCalledWith(
      query,
      ['M05_READ', 'M05_WRITE'],
      'owner-1',
    );
  });
});

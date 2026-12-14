import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MODULE_PERMISSION_CODES } from '../permissions/permission-action-map';
import {
  QuestionNotFoundError,
  QuestionSetNotFoundError,
} from './question-set.errors';
import { QuestionTypeRuleViolationError } from './question-type-rules';
import { QuestionSetsRepository } from './question-sets.repository';
import type { CreateQuestionSetDto } from './create-question-set.dto';
import type { UpdateQuestionSetDto } from './update-question-set.dto';
import type {
  QuestionSetQueryDto,
  ReplaceQuestionSetTagsDto,
} from './question-set-query.dto';
import type { RawQuestionInput } from './question-type-rules';

export const QUESTION_SET_READ_PERMISSION = MODULE_PERMISSION_CODES.M05_READ;
export const QUESTION_SET_MANAGE_PERMISSION = MODULE_PERMISSION_CODES.M05_WRITE;
export const QUESTION_SET_MAX_OFFSET = 100_000;
export const COPY_SUFFIX = '（副本）';

@Injectable()
export class QuestionSetsService {
  private readonly logger = new Logger(QuestionSetsService.name);

  constructor(private readonly repository: QuestionSetsRepository) {}

  async createQuestionSet(
    input: CreateQuestionSetDto,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    try {
      return await this.repository.createQuestionSet(ownerAccountId, input);
    } catch (error) {
      throw this.unexpected(error, 'Question set creation failed.');
    }
  }

  async listQuestionSets(
    query: QuestionSetQueryDto,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_READ_PERMISSION);
    const offset = (query.page - 1) * query.limit;
    if (!Number.isSafeInteger(offset) || offset > QUESTION_SET_MAX_OFFSET) {
      throw new BadRequestException({
        code: 'M05_PAGE_OFFSET_OUT_OF_RANGE',
        message: `The requested page offset must not exceed ${QUESTION_SET_MAX_OFFSET}.`,
      });
    }
    try {
      return await this.repository.listQuestionSets(ownerAccountId, query);
    } catch (error) {
      throw this.unexpected(
        error,
        'Question set query is temporarily unavailable.',
        'M05_QUERY_UNAVAILABLE',
      );
    }
  }

  async getQuestionSet(
    questionSetId: string,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_READ_PERMISSION);
    try {
      const detail = await this.repository.findQuestionSetDetail(
        ownerAccountId,
        questionSetId,
      );
      if (!detail) throw this.notFound();
      return detail;
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw this.unexpected(
        error,
        'Question set query is temporarily unavailable.',
        'M05_QUERY_UNAVAILABLE',
      );
    }
  }

  async updateQuestionSet(
    questionSetId: string,
    input: UpdateQuestionSetDto,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    if (
      input.name === undefined &&
      input.topic === undefined &&
      input.description === undefined
    ) {
      throw new BadRequestException({
        code: 'M05_UPDATE_EMPTY',
        message: 'Provide at least one question set field to update.',
      });
    }
    try {
      return await this.repository.updateQuestionSetFields(
        ownerAccountId,
        questionSetId,
        input,
      );
    } catch (error) {
      throw this.mapWriteErrors(error, 'Question set update failed.');
    }
  }

  async softDeleteQuestionSet(
    questionSetId: string,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    try {
      return await this.repository.softDeleteQuestionSet(
        ownerAccountId,
        questionSetId,
      );
    } catch (error) {
      throw this.mapWriteErrors(error, 'Question set deletion failed.');
    }
  }

  async restoreQuestionSet(
    questionSetId: string,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    try {
      return await this.repository.restoreQuestionSet(
        ownerAccountId,
        questionSetId,
      );
    } catch (error) {
      throw this.mapWriteErrors(error, 'Question set restore failed.');
    }
  }

  async copyQuestionSet(
    questionSetId: string,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    try {
      const source = await this.repository.findQuestionSetDetail(
        ownerAccountId,
        questionSetId,
      );
      if (!source) throw this.notFound();
      // 副本名稱預設加「（副本）」；同名時依序加流水號（一般題庫名稱允許重複）。
      const copyName = await this.repository.buildCopyName(
        ownerAccountId,
        source.name,
      );
      return await this.repository.copyQuestionSet(
        ownerAccountId,
        questionSetId,
        copyName,
      );
    } catch (error) {
      throw this.mapWriteErrors(error, 'Question set copy failed.');
    }
  }

  async replaceQuestionSetTags(
    questionSetId: string,
    input: ReplaceQuestionSetTagsDto,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    try {
      return await this.repository.replaceQuestionSetTags(
        ownerAccountId,
        questionSetId,
        input.tags,
      );
    } catch (error) {
      throw this.mapWriteErrors(error, 'Question set tag update failed.');
    }
  }

  async createQuestion(
    questionSetId: string,
    input: RawQuestionInput,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    try {
      return await this.repository.createQuestion(
        ownerAccountId,
        questionSetId,
        input,
      );
    } catch (error) {
      throw this.mapWriteErrors(error, 'Question creation failed.');
    }
  }

  async replaceQuestion(
    questionSetId: string,
    questionId: string,
    input: RawQuestionInput,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    try {
      return await this.repository.replaceQuestion(
        ownerAccountId,
        questionSetId,
        questionId,
        input,
      );
    } catch (error) {
      throw this.mapWriteErrors(error, 'Question update failed.');
    }
  }

  async deleteQuestion(
    questionSetId: string,
    questionId: string,
    permissionCodes: string[],
    ownerAccountId: string,
  ) {
    this.requirePermission(permissionCodes, QUESTION_SET_MANAGE_PERMISSION);
    try {
      return await this.repository.deleteQuestion(
        ownerAccountId,
        questionSetId,
        questionId,
      );
    } catch (error) {
      throw this.mapWriteErrors(error, 'Question deletion failed.');
    }
  }

  private requirePermission(permissionCodes: string[], requiredCode: string) {
    if (!permissionCodes.includes(requiredCode)) {
      throw new ForbiddenException({
        code: 'M05_PERMISSION_REQUIRED',
        message: `The ${requiredCode} permission is required for this operation.`,
      });
    }
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      code: 'M05_QUESTION_SET_NOT_FOUND',
      message: 'Question set not found within the caller ownership scope.',
    });
  }

  /** 已知業務錯誤原樣轉出；資料庫唯一索引衝突（選項／標籤重複）轉 409；未知一律 503，不洩漏內部資訊。 */
  private mapWriteErrors(error: unknown, summary: string): never {
    if (
      error instanceof NotFoundException ||
      error instanceof BadRequestException ||
      error instanceof ForbiddenException
    ) {
      throw error;
    }
    if (error instanceof QuestionTypeRuleViolationError) throw error;
    if (error instanceof QuestionSetNotFoundError) throw this.notFound();
    if (error instanceof QuestionNotFoundError) {
      throw new NotFoundException({
        code: 'M05_QUESTION_NOT_FOUND',
        message: 'Question not found within the caller ownership scope.',
      });
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code: string }).code === 'P2002'
    ) {
      throw new ConflictException({
        code: 'M05_DUPLICATE_CONTENT',
        message:
          'Option or tag text duplicates existing content after trimming.',
      });
    }
    this.logger.error(summary);
    throw new ServiceUnavailableException({
      code: 'M05_STORAGE_UNAVAILABLE',
      message: 'Question set service is temporarily unavailable, please retry.',
    });
  }

  private unexpected(
    error: unknown,
    summary: string,
    code = 'M05_STORAGE_UNAVAILABLE',
  ): never {
    if (
      error instanceof NotFoundException ||
      error instanceof BadRequestException ||
      error instanceof ForbiddenException
    ) {
      throw error;
    }
    if (error instanceof QuestionTypeRuleViolationError) throw error;
    if (error instanceof QuestionSetNotFoundError) throw this.notFound();
    this.logger.error(summary);
    throw new ServiceUnavailableException({
      code,
      message: 'Question set service is temporarily unavailable, please retry.',
    });
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-app/client';
import { PrismaService } from '../database/prisma.service';
import {
  QuestionNotFoundError,
  QuestionSetNotFoundError,
} from './question-set.errors';
import { validateQuestionInput } from './question-type-rules';
import type { QuestionType } from './question.dto';
import type { CreateQuestionSetDto } from './create-question-set.dto';
import type { UpdateQuestionSetDto } from './update-question-set.dto';
import type {
  QuestionSetQueryDto,
  QuestionSetSortField,
} from './question-set-query.dto';
import type { RawQuestionInput } from './question-type-rules';

export interface QuestionSetSummary {
  questionSetId: string;
  name: string;
  topic: string | null;
  description: string | null;
  tags: string[];
  questionCount: number;
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
}

type QueryExecutor = Prisma.TransactionClient | PrismaService['client'];

export interface QuestionSetQuestion {
  questionId: string;
  stem: string;
  questionType: QuestionType;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  options: Array<{
    optionId: string;
    optionText: string;
    isCorrect: boolean;
    sortOrder: number;
  }>;
}

export interface QuestionSetDetail extends QuestionSetSummary {
  copiedFromQuestionSetId: string | null;
  questions: QuestionSetQuestion[];
}

export interface QuestionSetPage {
  items: QuestionSetSummary[];
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
}

const QUESTION_SET_SORT_SQL: Record<QuestionSetSortField, string> = {
  updatedAt: 'question_set.updated_at',
  name: 'lower(question_set.name)',
};

interface QuestionSetRow {
  questionSetId: string;
  name: string;
  topic: string | null;
  description: string | null;
  isDeleted: boolean;
  copiedFromQuestionSetId?: string | null;
  createdAt: string;
  updatedAt: string;
  tags: string[] | string;
  questionCount: number | bigint;
}

const SET_COLUMN_SELECT = Prisma.sql`
  SELECT
    question_set.id::text AS "questionSetId",
    question_set.name AS name,
    question_set.topic AS topic,
    question_set.description AS description,
    question_set.is_deleted AS "isDeleted",
    question_set.copied_from_set_id::text AS "copiedFromQuestionSetId",
    to_char(question_set.created_at AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
    to_char(question_set.updated_at AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt",
    COALESCE(tag_names.tags, ARRAY[]::text[]) AS tags,
    COALESCE(question_counts.count, 0)::int AS "questionCount"
  FROM app.question_set
  LEFT JOIN LATERAL (
    SELECT ARRAY_AGG(tag.name ORDER BY tag.name) AS tags
    FROM app.question_set_tag AS question_set_tag
    JOIN app.tag AS tag ON tag.id = question_set_tag.tag_id
    WHERE question_set_tag.question_set_id = question_set.id
  ) AS tag_names ON true
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS count
    FROM app.question AS question
    WHERE question.question_set_id = question_set.id
  ) AS question_counts ON true
`;

function parseTags(value: QuestionSetRow['tags']): string[] {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value !== '') {
    return JSON.parse(value) as string[];
  }
  return [];
}

function toQuestionSetSummary(row: QuestionSetRow): QuestionSetSummary {
  return {
    questionSetId: row.questionSetId,
    name: row.name,
    topic: row.topic,
    description: row.description,
    tags: parseTags(row.tags),
    questionCount: Number(row.questionCount),
    isDeleted: row.isDeleted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function escapedLike(value: string): string {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

@Injectable()
export class QuestionSetsRepository {
  private readonly logger = new Logger(QuestionSetsRepository.name);

  constructor(private readonly prismaService: PrismaService) {}

  async createQuestionSet(
    ownerId: string,
    input: CreateQuestionSetDto,
  ): Promise<QuestionSetDetail> {
    const created = await this.prismaService.client.question_set.create({
      data: {
        owner_user_id: ownerId,
        name: input.name,
        topic: input.topic ?? null,
        description: input.description ?? null,
      },
      select: { id: true },
    });
    return this.readOwnDetailOrThrow(ownerId, created.id);
  }

  async listQuestionSets(
    ownerId: string,
    input: QuestionSetQueryDto,
  ): Promise<QuestionSetPage> {
    const escapedSearch = input.search?.replace(/[\\%_]/g, '\\$&');
    const searchClause = escapedSearch
      ? Prisma.sql`AND (
          question_set.name ILIKE ${`%${escapedSearch}%`} ESCAPE E'\\\\'
          OR question_set.topic ILIKE ${`%${escapedSearch}%`} ESCAPE E'\\\\'
          OR EXISTS (
            SELECT 1
            FROM app.question_set_tag AS search_set_tag
            JOIN app.tag AS search_tag ON search_tag.id = search_set_tag.tag_id
            WHERE search_set_tag.question_set_id = question_set.id
              AND search_tag.name ILIKE ${`%${escapedSearch}%`} ESCAPE E'\\\\'
          )
        )`
      : Prisma.empty;

    const topicClause = input.topic
      ? Prisma.sql`AND question_set.topic ILIKE ${escapedLike(input.topic)} ESCAPE E'\\\\'`
      : Prisma.empty;

    const tagClause = input.tag
      ? Prisma.sql`AND EXISTS (
          SELECT 1
          FROM app.question_set_tag AS filter_set_tag
          JOIN app.tag AS filter_tag ON filter_tag.id = filter_set_tag.tag_id
          WHERE filter_set_tag.question_set_id = question_set.id
            AND filter_tag.name ILIKE ${escapedLike(input.tag)} ESCAPE E'\\\\'
        )`
      : Prisma.empty;

    // 預設列出一般清單；deleted=true 只列回收桶（軟刪除題庫）。
    const visibilityClause =
      input.deleted === 'true'
        ? Prisma.sql`AND question_set.is_deleted`
        : Prisma.sql`AND NOT question_set.is_deleted`;

    const sortColumn = QUESTION_SET_SORT_SQL[input.sortBy];
    const direction = input.sortDirection.toUpperCase();
    const offset = (input.page - 1) * input.limit;

    const { rows, total } = await this.prismaService.client.$transaction(
      async (transaction) => {
        const pageRows = await transaction.$queryRaw<
          QuestionSetRow[]
        >(Prisma.sql`
          ${SET_COLUMN_SELECT}
          WHERE question_set.owner_user_id = ${ownerId}::uuid
            ${visibilityClause}
            ${topicClause}
            ${tagClause}
            ${searchClause}
          ORDER BY ${Prisma.raw(sortColumn)} ${Prisma.raw(direction)}, question_set.id ASC
          LIMIT ${input.limit}
          OFFSET ${offset}
        `);
        const countingRows = await transaction.$queryRaw<
          Array<{ total: bigint }>
        >(
          Prisma.sql`
            SELECT COUNT(*)::bigint AS total
            FROM app.question_set
            WHERE question_set.owner_user_id = ${ownerId}::uuid
              ${visibilityClause}
              ${topicClause}
              ${tagClause}
              ${searchClause}
          `,
        );
        return { rows: pageRows, total: Number(countingRows[0]?.total ?? 0) };
      },
    );

    const totalItems = total;
    const totalPages =
      totalItems === 0 ? 1 : Math.ceil(totalItems / input.limit);
    return {
      items: rows.map(toQuestionSetSummary),
      page: input.page,
      limit: input.limit,
      totalItems,
      totalPages,
      hasNextPage: input.page < totalPages,
    };
  }

  /** 擁有者檢查由 SQL WHERE（owner_user_id）執行；找不到一律回 null，呼叫端以 404 回覆（不洩漏存在性）。 */
  async findQuestionSetDetail(
    ownerId: string,
    questionSetId: string,
  ): Promise<QuestionSetDetail | null> {
    return this.findQuestionSetDetailOn(
      this.prismaService.client,
      ownerId,
      questionSetId,
    );
  }

  private async findQuestionSetDetailOn(
    executor: QueryExecutor,
    ownerId: string,
    questionSetId: string,
  ): Promise<QuestionSetDetail | null> {
    const rows = await executor.$queryRaw<QuestionSetRow[]>(Prisma.sql`
      ${SET_COLUMN_SELECT}
      WHERE question_set.id = ${questionSetId}::uuid
        AND question_set.owner_user_id = ${ownerId}::uuid
    `);
    const found = rows[0];
    if (!found) return null;
    const summary = toQuestionSetSummary(found);
    const questions = await this.readQuestionsOn(executor, questionSetId);
    return {
      ...summary,
      copiedFromQuestionSetId: found.copiedFromQuestionSetId ?? null,
      questions,
    };
  }

  private async readOwnDetailOrThrow(
    ownerId: string,
    questionSetId: string,
  ): Promise<QuestionSetDetail> {
    const detail = await this.findQuestionSetDetail(ownerId, questionSetId);
    if (!detail) throw new QuestionSetNotFoundError();
    return detail;
  }

  /** 交易內讀取必須用 transaction client，否則看不到本交易尚未提交的寫入。 */
  private async readOwnDetailOnOrThrow(
    executor: QueryExecutor,
    ownerId: string,
    questionSetId: string,
  ): Promise<QuestionSetDetail> {
    const detail = await this.findQuestionSetDetailOn(
      executor,
      ownerId,
      questionSetId,
    );
    if (!detail) throw new QuestionSetNotFoundError();
    return detail;
  }

  private async readQuestionsOn(
    executor: QueryExecutor,
    questionSetId: string,
  ): Promise<QuestionSetQuestion[]> {
    const questionRows = await executor.$queryRaw<
      Array<{
        questionId: string;
        stem: string;
        questionType: QuestionType;
        sortOrder: number;
        createdAt: string;
        updatedAt: string;
      }>
    >(
      Prisma.sql`
      SELECT
        question.id::text AS "questionId",
        question.stem AS stem,
        question.question_type::text AS "questionType",
        question.sort_order AS "sortOrder",
        to_char(question.created_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
        to_char(question.updated_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt"
      FROM app.question AS question
      WHERE question.question_set_id = ${questionSetId}::uuid
      ORDER BY question.sort_order ASC
    `,
    );
    if (questionRows.length === 0) return [];

    const optionRows = await executor.$queryRaw<
      Array<{
        questionId: string;
        optionId: string;
        optionText: string;
        isCorrect: boolean;
        sortOrder: number;
      }>
    >(
      Prisma.sql`
      SELECT
        question_option.question_id::text AS "questionId",
        question_option.id::text AS "optionId",
        question_option.option_text AS "optionText",
        question_option.is_correct AS "isCorrect",
        question_option.sort_order AS "sortOrder"
      FROM app.question_option AS question_option
      JOIN app.question AS question ON question.id = question_option.question_id
      WHERE question.question_set_id = ${questionSetId}::uuid
      ORDER BY question.sort_order ASC, question_option.sort_order ASC
    `,
    );

    const byQuestion = new Map<string, QuestionSetQuestion>();
    for (const questionRow of questionRows) {
      byQuestion.set(questionRow.questionId, { ...questionRow, options: [] });
    }
    for (const optionRow of optionRows) {
      byQuestion.get(optionRow.questionId)?.options.push({
        optionId: optionRow.optionId,
        optionText: optionRow.optionText,
        isCorrect: optionRow.isCorrect,
        sortOrder: optionRow.sortOrder,
      });
    }
    return [...byQuestion.values()];
  }

  async updateQuestionSetFields(
    ownerId: string,
    questionSetId: string,
    input: UpdateQuestionSetDto,
  ): Promise<QuestionSetDetail> {
    // D10：同一題庫的並行修改採最後提交者勝，不帶版本檢查。
    await this.prismaService.client.question_set.updateMany({
      where: { id: questionSetId, owner_user_id: ownerId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.topic !== undefined ? { topic: input.topic } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        updated_at: new Date(),
      },
    });
    return this.readOwnDetailOrThrow(ownerId, questionSetId);
  }

  async softDeleteQuestionSet(
    ownerId: string,
    questionSetId: string,
  ): Promise<QuestionSetDetail> {
    // 冪等：已軟刪除者不重複寫入，直接回讀現狀。
    await this.prismaService.client.question_set.updateMany({
      where: {
        id: questionSetId,
        owner_user_id: ownerId,
        is_deleted: false,
      },
      data: {
        is_deleted: true,
        deleted_at: new Date(),
        updated_at: new Date(),
      },
    });
    return this.readOwnDetailOrThrow(ownerId, questionSetId);
  }

  async restoreQuestionSet(
    ownerId: string,
    questionSetId: string,
  ): Promise<QuestionSetDetail> {
    await this.prismaService.client.question_set.updateMany({
      where: {
        id: questionSetId,
        owner_user_id: ownerId,
        is_deleted: true,
      },
      data: { is_deleted: false, deleted_at: null, updated_at: new Date() },
    });
    return this.readOwnDetailOrThrow(ownerId, questionSetId);
  }

  /** 複製：單一交易內建立副本並完整複製題目、選項與標籤關聯；副本歸屬操作者。 */
  async copyQuestionSet(
    ownerId: string,
    questionSetId: string,
    name: string,
  ): Promise<QuestionSetDetail> {
    return this.prismaService.client.$transaction(async (transaction) => {
      const source = await transaction.question_set.findFirst({
        where: { id: questionSetId, owner_user_id: ownerId },
        select: { id: true },
      });
      if (!source) throw new QuestionSetNotFoundError();

      const copy = await transaction.question_set.create({
        data: {
          owner_user_id: ownerId,
          name,
          copied_from_set_id: source.id,
        },
        select: { id: true },
      });

      // 題目＋選項：逐題複製以保留 sort_order 與 is_correct；修改或刪除副本不動來源。
      const sourceQuestions = await transaction.question.findMany({
        where: { question_set_id: source.id },
        include: { question_option: true },
        orderBy: { sort_order: 'asc' },
      });
      for (const sourceQuestion of sourceQuestions) {
        const copiedQuestion = await transaction.question.create({
          data: {
            question_set_id: copy.id,
            stem: sourceQuestion.stem,
            question_type: sourceQuestion.question_type,
            sort_order: sourceQuestion.sort_order,
          },
          select: { id: true },
        });
        for (const sourceOption of sourceQuestion.question_option) {
          await transaction.question_option.create({
            data: {
              question_id: copiedQuestion.id,
              option_text: sourceOption.option_text,
              is_correct: sourceOption.is_correct,
              sort_order: sourceOption.sort_order,
            },
          });
        }
      }

      // 標籤：關聯到本人既有的同名標籤；不存在時於該老師範圍內建立
      //（uq_tag_owner_name 唯一索引為後盾，併發撞名由 ON CONFLICT 冪等處理）。
      const sourceTags = await transaction.question_set_tag.findMany({
        where: { question_set_id: source.id },
        include: { tag: true },
      });
      for (const sourceTag of sourceTags) {
        const [ownedTag] = await transaction.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            INSERT INTO app.tag (owner_user_id, name)
            VALUES (${ownerId}::uuid, ${sourceTag.tag.name})
            ON CONFLICT (owner_user_id, lower(trim(name))) DO UPDATE
              SET name = app.tag.name
            RETURNING id::text AS id
          `,
        );
        await transaction.question_set_tag.create({
          data: { question_set_id: copy.id, tag_id: ownedTag.id },
        });
      }

      return this.readOwnDetailOnOrThrow(transaction, ownerId, copy.id);
    });
  }

  /** 以完整標籤集合原子重設題庫標籤（沿用 M04 完整集合語意）。 */
  async replaceQuestionSetTags(
    ownerId: string,
    questionSetId: string,
    tags: string[],
  ): Promise<QuestionSetDetail> {
    return this.prismaService.client.$transaction(async (transaction) => {
      const source = await transaction.question_set.findFirst({
        where: { id: questionSetId, owner_user_id: ownerId },
        select: { id: true },
      });
      if (!source) throw new QuestionSetNotFoundError();

      // 標籤名於交易內先去空白、不分大小寫去重（uq_tag_owner_name 為後盾）。
      const tagIds: string[] = [];
      const seen = new Set<string>();
      for (const tagInput of tags) {
        const name = tagInput.trim();
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const [ownedTag] = await transaction.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            INSERT INTO app.tag (owner_user_id, name)
            VALUES (${ownerId}::uuid, ${name})
            ON CONFLICT (owner_user_id, lower(trim(name))) DO UPDATE
              SET name = app.tag.name
            RETURNING id::text AS id
          `,
        );
        tagIds.push(ownedTag.id);
      }

      await transaction.question_set_tag.deleteMany({
        where: { question_set_id: questionSetId },
      });
      for (const tagId of tagIds) {
        await transaction.question_set_tag.create({
          data: { question_set_id: questionSetId, tag_id: tagId },
        });
      }

      await transaction.question_set.update({
        where: { id: questionSetId },
        data: { updated_at: new Date() },
        select: { id: true },
      });

      return this.readOwnDetailOnOrThrow(transaction, ownerId, questionSetId);
    });
  }

  async createQuestion(
    ownerId: string,
    questionSetId: string,
    input: RawQuestionInput,
  ): Promise<QuestionSetDetail> {
    const validated = validateQuestionInput(input);
    return this.prismaService.client.$transaction(async (transaction) => {
      const questionSet = await transaction.question_set.findFirst({
        where: { id: questionSetId, owner_user_id: ownerId },
        select: { id: true, is_deleted: true },
      });
      if (!questionSet || questionSet.is_deleted)
        throw new QuestionSetNotFoundError();

      const lastQuestion = await transaction.question.findFirst({
        where: { question_set_id: questionSetId },
        orderBy: { sort_order: 'desc' },
        select: { sort_order: true },
      });
      const sortOrder = (lastQuestion?.sort_order ?? 0) + 1;

      const createdQuestion = await transaction.question.create({
        data: {
          question_set_id: questionSetId,
          stem: validated.stem,
          question_type: validated.questionType as QuestionType,
          sort_order: sortOrder,
        },
        select: { id: true },
      });
      await this.createOptionsWithin(
        transaction,
        createdQuestion.id,
        validated.options,
      );
      await transaction.question_set.update({
        where: { id: questionSetId },
        data: { updated_at: new Date() },
        select: { id: true },
      });

      return this.readOwnDetailOnOrThrow(transaction, ownerId, questionSetId);
    });
  }

  /** 整題取代：同一交易內更新題幹／題型並先刪後寫全部選項；無部分寫入。 */
  async replaceQuestion(
    ownerId: string,
    questionSetId: string,
    questionId: string,
    input: RawQuestionInput,
  ): Promise<QuestionSetDetail> {
    const validated = validateQuestionInput(input);
    return this.prismaService.client.$transaction(async (transaction) => {
      const questionSet = await transaction.question_set.findFirst({
        where: { id: questionSetId, owner_user_id: ownerId },
        select: { is_deleted: true },
      });
      if (!questionSet || questionSet.is_deleted)
        throw new QuestionSetNotFoundError();

      const question = await transaction.question.findFirst({
        where: { id: questionId, question_set_id: questionSetId },
        select: { id: true },
      });
      if (!question) throw new QuestionNotFoundError();

      await transaction.question.update({
        where: { id: question.id },
        data: {
          stem: validated.stem,
          question_type: validated.questionType as QuestionType,
          updated_at: new Date(),
        },
      });
      await transaction.question_option.deleteMany({
        where: { question_id: question.id },
      });
      await this.createOptionsWithin(
        transaction,
        question.id,
        validated.options,
      );
      await transaction.question_set.update({
        where: { id: questionSetId },
        data: { updated_at: new Date() },
        select: { id: true },
      });

      return this.readOwnDetailOnOrThrow(transaction, ownerId, questionSetId);
    });
  }

  /** 刪除題目：在同一交易內刪除及其後題目重排（sort_order 保持連續）；被活動引用仍可刪除（快照不受影響）。 */
  async deleteQuestion(
    ownerId: string,
    questionSetId: string,
    questionId: string,
  ): Promise<QuestionSetDetail> {
    return this.prismaService.client.$transaction(async (transaction) => {
      const questionSet = await transaction.question_set.findFirst({
        where: { id: questionSetId, owner_user_id: ownerId },
        select: { is_deleted: true },
      });
      if (!questionSet || questionSet.is_deleted)
        throw new QuestionSetNotFoundError();

      const question = await transaction.question.findFirst({
        where: { id: questionId, question_set_id: questionSetId },
        select: { id: true, sort_order: true },
      });
      if (!question) throw new QuestionNotFoundError();

      await transaction.question_option.deleteMany({
        where: { question_id: question.id },
      });
      await transaction.question.delete({ where: { id: question.id } });

      await transaction.$executeRaw`
        UPDATE app.question
        SET sort_order = sort_order - 1
        WHERE question_set_id = ${questionSetId}::uuid
          AND sort_order > ${question.sort_order}
      `;
      await transaction.question_set.update({
        where: { id: questionSetId },
        data: { updated_at: new Date() },
        select: { id: true },
      });

      return this.readOwnDetailOnOrThrow(transaction, ownerId, questionSetId);
    });
  }

  /** 產生副本名稱：「（副本）」後綴；若本人範圍內已有同名則依序加流水號。 */
  async buildCopyName(ownerId: string, sourceName: string): Promise<string> {
    const baseName = `${sourceName}（副本）`;
    const takenNames = await this.prismaService.client.$queryRaw<
      Array<{ name: string }>
    >(Prisma.sql`
      SELECT name
      FROM app.question_set
      WHERE owner_user_id = ${ownerId}::uuid
        AND lower(name) IN (
          ${baseName.toLowerCase()},
          ${(baseName + '2').toLowerCase()},
          ${(baseName + '3').toLowerCase()},
          ${(baseName + '4').toLowerCase()},
          ${(baseName + '5').toLowerCase()}
        )
    `);
    const taken = new Set(takenNames.map((row) => row.name.toLowerCase()));
    if (!taken.has(baseName.toLowerCase())) return baseName;
    for (let sequence = 2; sequence <= 100; sequence += 1) {
      const candidate = `${baseName}${sequence}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    // 流水號超過 100：擴大查詢範圍重新比對（防禦性路徑）。
    const allTaken = await this.prismaService.client.$queryRaw<
      Array<{ name: string }>
    >(
      Prisma.sql`
        SELECT name
        FROM app.question_set
        WHERE owner_user_id = ${ownerId}::uuid
          AND lower(name) LIKE ${`${baseName.toLowerCase()}%`}
      `,
    );
    const allTakenSet = new Set(allTaken.map((row) => row.name.toLowerCase()));
    for (let sequence = 6; ; sequence += 1) {
      const candidate = `${baseName}${sequence}`;
      if (!allTakenSet.has(candidate.toLowerCase())) return candidate;
    }
  }

  private async createOptionsWithin(
    transaction: Prisma.TransactionClient,
    questionId: string,
    options: Array<{ optionText: string; isCorrect: boolean }>,
  ): Promise<void> {
    for (let index = 0; index < options.length; index += 1) {
      const option = options[index];
      await transaction.question_option.create({
        data: {
          question_id: questionId,
          option_text: option.optionText,
          is_correct: option.isCorrect,
          sort_order: index + 1,
        },
      });
    }
  }
}

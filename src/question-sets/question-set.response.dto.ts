import { ApiProperty } from '@nestjs/swagger';
import type { QuestionType } from './question.dto';

export class QuestionSetSummaryDto {
  @ApiProperty({ description: '題庫 ID（UUID）。' })
  questionSetId!: string;

  @ApiProperty({ description: '題庫名稱。' })
  name!: string;

  @ApiProperty({ description: '主題；未填為 null。', nullable: true })
  topic!: string | null;

  @ApiProperty({ description: '描述；未填為 null。', nullable: true })
  description!: string | null;

  @ApiProperty({ description: '標籤名稱清單。' })
  tags!: string[];

  @ApiProperty({ description: '題數。' })
  questionCount!: number;

  @ApiProperty({ description: '是否處於軟刪除狀態。' })
  isDeleted!: boolean;

  @ApiProperty({ description: '建立時間（ISO 8601 UTC）。' })
  createdAt!: string;

  @ApiProperty({ description: '最後更新時間（ISO 8601 UTC）。' })
  updatedAt!: string;
}

export class QuestionSetListResponseDto {
  @ApiProperty({ type: [QuestionSetSummaryDto] })
  items!: QuestionSetSummaryDto[];

  @ApiProperty({ description: '目前頁碼，從 1 開始。' })
  page!: number;

  @ApiProperty({ description: '每頁筆數。' })
  limit!: number;

  @ApiProperty({ description: '總筆數。' })
  totalItems!: number;

  @ApiProperty({ description: '總頁數。' })
  totalPages!: number;

  @ApiProperty({ description: '是否有下一頁。' })
  hasNextPage!: boolean;
}

export class QuestionOptionResponseDto {
  @ApiProperty({ description: '選項 ID（UUID）。' })
  optionId!: string;

  @ApiProperty({ description: '選項文字。' })
  optionText!: string;

  @ApiProperty({ description: '是否為正確答案。' })
  isCorrect!: boolean;

  @ApiProperty({ description: '題內選項順序，從 1 開始。' })
  sortOrder!: number;
}

export class QuestionResponseDto {
  @ApiProperty({ description: '題目 ID（UUID）。' })
  questionId!: string;

  @ApiProperty({ description: '題幹。' })
  stem!: string;

  @ApiProperty({
    description: '題型。',
    enum: ['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'VOTE', 'OPEN_TEXT'],
  })
  questionType!: QuestionType;

  @ApiProperty({ description: '題庫內排序，從 1 開始。' })
  sortOrder!: number;

  @ApiProperty({ type: [QuestionOptionResponseDto] })
  options!: QuestionOptionResponseDto[];

  @ApiProperty({ description: '建立時間（ISO 8601 UTC）。' })
  createdAt!: string;

  @ApiProperty({ description: '最後更新時間（ISO 8601 UTC）。' })
  updatedAt!: string;
}

export class QuestionSetDetailResponseDto extends QuestionSetSummaryDto {
  @ApiProperty({ type: [QuestionResponseDto] })
  questions!: QuestionResponseDto[];

  @ApiProperty({
    description: '複製來源題庫 ID（UUID）；非副本為 null。',
    nullable: true,
  })
  copiedFromQuestionSetId!: string | null;
}

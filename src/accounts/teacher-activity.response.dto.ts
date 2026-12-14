import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TeacherActivityAnswerDistributionDto {
  @ApiProperty({ description: '題目選項文字；不包含任何學員識別或個別作答。' })
  option!: string;

  @ApiProperty({ minimum: 0 })
  count!: number;
}

export class TeacherActivityQuestionSummaryDto {
  @ApiProperty({ format: 'uuid' })
  questionId!: string;

  @ApiProperty({ minimum: 1 })
  questionNumber!: number;

  @ApiProperty({
    enum: ['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'VOTE', 'OPEN_TEXT'],
  })
  questionType!: string;

  @ApiProperty({ minimum: 0 })
  eligibleCount!: number;

  @ApiProperty({ minimum: 0 })
  answeredCount!: number;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    maximum: 1,
    description: '僅適用具標準答案且有資格人數的選擇題；多選須全對。',
  })
  correctRate!: number | null;

  @ApiProperty({ type: [TeacherActivityAnswerDistributionDto] })
  answerDistribution!: TeacherActivityAnswerDistributionDto[];
}

export class TeacherActivityAggregateDto {
  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 1 })
  overallCorrectRate!: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 1 })
  overallCompletionRate!: number | null;

  @ApiProperty({ minimum: 0 })
  textFeedbackCount!: number;
}

export class TeacherPublishedLeaderboardSummaryDto {
  @ApiProperty()
  published!: boolean;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    description:
      '僅回傳已公布排行榜的彙總筆數，不回傳學員／隊伍名稱、名次或分數。',
  })
  entryCount!: number | null;
}

export class TeacherActivityItemDto {
  @ApiProperty({ format: 'uuid' })
  activityId!: string;

  @ApiProperty()
  title!: string;

  @ApiPropertyOptional({ nullable: true, format: 'date' })
  activityDate!: string | null;

  @ApiProperty({ enum: ['NOT_STARTED', 'IN_PROGRESS', 'ENDED'] })
  status!: string;

  @ApiProperty({ minimum: 0 })
  joinedCount!: number;

  @ApiProperty({ type: TeacherActivityAggregateDto })
  summary!: TeacherActivityAggregateDto;

  @ApiProperty({ type: [TeacherActivityQuestionSummaryDto] })
  questions!: TeacherActivityQuestionSummaryDto[];

  @ApiProperty({ type: TeacherPublishedLeaderboardSummaryDto })
  leaderboardSummary!: TeacherPublishedLeaderboardSummaryDto;
}

export class TeacherActivityListResponseDto {
  @ApiProperty({ type: [TeacherActivityItemDto] })
  items!: TeacherActivityItemDto[];

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalItems!: number;

  @ApiProperty()
  totalPages!: number;

  @ApiProperty()
  hasNextPage!: boolean;
}

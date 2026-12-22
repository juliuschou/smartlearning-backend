import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsString,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const QUESTION_TYPES = [
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
  'VOTE',
  'OPEN_TEXT',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export class QuestionOptionDto {
  @ApiProperty({
    description: '選項文字：必填、Unicode、去首尾空白；同一題內不得重複。',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  optionText!: string;

  @ApiProperty({
    description: '是否為正確答案；數量規則依題型驗證，投票選項皆為 false。',
    default: false,
  })
  @IsBoolean()
  isCorrect = false;
}

export class QuestionPayloadDto {
  @ApiProperty({ description: '題幹：必填、去首尾空白後不得為空白。' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  stem!: string;

  @ApiProperty({ enum: QUESTION_TYPES })
  @IsIn(QUESTION_TYPES)
  questionType!: QuestionType;

  @ApiProperty({
    type: [QuestionOptionDto],
    description:
      '選項：單選、多選及投票須至少 2 個非空且不重複選項；投票不設正確答案；開放式文字不提供選項。',
  })
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuestionOptionDto)
  options!: QuestionOptionDto[];
}

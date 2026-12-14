import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ReplaceQuestionSetTagsDto {
  @ApiProperty({
    type: [String],
    description:
      '標籤完整集合：去首尾空白、不分大小寫去重後原子重設；空字串視為未填。',
  })
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item) => item !== '')
      : value,
  )
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  tags!: string[];
}

export const QUESTION_SET_SORT_FIELDS = ['updatedAt', 'name'] as const;
export type QuestionSetSortField = (typeof QUESTION_SET_SORT_FIELDS)[number];

export class QuestionSetQueryDto {
  @ApiPropertyOptional({
    description: '搜尋名稱、主題及標籤；不分大小寫部分比對。',
    maxLength: 254,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(254)
  search?: string;

  @ApiPropertyOptional({
    description: '主題篩選：不分大小寫部分比對。',
    maxLength: 254,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(254)
  topic?: string;

  @ApiPropertyOptional({
    description: '標籤篩選：不分大小寫、去首尾空白後比對。',
    maxLength: 254,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(254)
  tag?: string;

  @ApiPropertyOptional({
    description:
      '是否列出已軟刪除題庫；false（預設）列一般清單，true 只列已刪除題庫（回收桶）。',
    default: false,
  })
  @IsOptional()
  @IsIn(['true', 'false'])
  deleted?: 'true' | 'false';

  @ApiPropertyOptional({
    description: '頁碼，從 1 開始；(page - 1) × limit 不可超過 100000。',
    minimum: 1,
    default: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({
    description: '每頁筆數，預設 20、上限 100。',
    minimum: 1,
    maximum: 100,
    default: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({
    enum: QUESTION_SET_SORT_FIELDS,
    default: 'updatedAt',
    description: '名稱排序不分大小寫升冪；更新時間預設新到舊。',
  })
  @IsOptional()
  @IsIn(QUESTION_SET_SORT_FIELDS)
  sortBy: QuestionSetSortField = 'updatedAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection: 'asc' | 'desc' = 'desc';
}

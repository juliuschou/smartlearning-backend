import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export const TEACHER_STATUSES = ['INVITED', 'ACTIVE', 'DISABLED'] as const;
export type TeacherStatus = (typeof TEACHER_STATUSES)[number];

export const TEACHER_SORT_FIELDS = [
  'createdAt',
  'name',
  'accountName',
  'email',
  'status',
] as const;
export type TeacherSortField = (typeof TEACHER_SORT_FIELDS)[number];

export class TeacherQueryDto {
  @ApiPropertyOptional({
    description: '搜尋姓名、帳號名稱或 Email。',
    maxLength: 254,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(254)
  search?: string;

  @ApiPropertyOptional({ enum: TEACHER_STATUSES })
  @IsOptional()
  @IsIn(TEACHER_STATUSES)
  status?: TeacherStatus;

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

  @ApiPropertyOptional({ enum: TEACHER_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(TEACHER_SORT_FIELDS)
  sortBy: TeacherSortField = 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection: 'asc' | 'desc' = 'desc';
}

import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';

function trimToNull({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export class UpdateQuestionSetDto {
  @ApiPropertyOptional({ description: '題庫名稱：去首尾空白後不得為空白。' })
  @ValidateIf((object, value) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({
    description: '主題：選填；傳 null 或空字串視為未填、清除既有值。',
  })
  @ValidateIf((object, value) => value !== undefined)
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  topic?: string | null;

  @ApiPropertyOptional({
    description: '描述：選填；傳 null 或空字串視為未填、清除既有值。',
  })
  @ValidateIf((object, value) => value !== undefined)
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  description?: string | null;
}

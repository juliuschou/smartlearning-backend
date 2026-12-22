import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

function trimToNull({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

export class CreateQuestionSetDto {
  @ApiProperty({ description: '題庫名稱：必填、去首尾空白後不得為空白。' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({
    description: '主題：選填；每題庫至多一個；空字串視為未填。',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  topic?: string | null;

  @ApiPropertyOptional({
    description: '描述：選填；純文字，不支援 Markdown／HTML；空字串視為未填。',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  description?: string | null;
}

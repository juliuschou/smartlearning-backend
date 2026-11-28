import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

@ValidatorConstraint({ name: 'teacherNameCodePoints', async: false })
class TeacherNameCodePointsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      typeof value === 'string' &&
      [...value.trim()].length >= 1 &&
      [...value.trim()].length <= 100
    );
  }

  defaultMessage(): string {
    return 'name must contain between 1 and 100 Unicode code points';
  }
}

export class UpdateTeacherDto {
  @ApiProperty({ description: '讀取明細或清單時取得的 updatedAt 版本值。' })
  @IsDateString({ strict: true })
  expectedUpdatedAt!: string;

  @ApiPropertyOptional({
    description: '姓名；去除首尾空白後 1–100 個 Unicode code point。',
    maxLength: 100,
  })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Validate(TeacherNameCodePointsConstraint)
  name?: string;

  @ApiPropertyOptional({
    description: '帳號名稱；限英數、句點、底線及連字號，3–32 字元。',
    minLength: 3,
    maxLength: 32,
  })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,32}$/)
  accountName?: string;

  @ApiPropertyOptional({
    description: 'Email；變更後須完成驗證才可重新登入。',
    maxLength: 254,
  })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({
    description: 'E.164 聯絡電話；傳 null 可清除。',
    nullable: true,
    example: '+886912345678',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(15)
  @Matches(/^\+[1-9][0-9]{1,14}$/)
  phone?: string | null;
}

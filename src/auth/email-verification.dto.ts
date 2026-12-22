import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export class VerifyEmailDto {
  @ApiProperty({ description: 'Email 驗證連結中的一次性 token。' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{40,64}$/)
  token!: string;
}

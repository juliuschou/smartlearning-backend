import { ApiProperty } from '@nestjs/swagger';
import { Matches, IsString } from 'class-validator';
import { ResetPasswordDto } from './password-reset.dto';

export class ActivateTeacherInvitationDto extends ResetPasswordDto {
  @ApiProperty({
    description: '由老師邀請 Email 一次性連結提供的啟用 token。',
    minLength: 40,
    maxLength: 64,
  })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{40,64}$/)
  declare token: string;
}

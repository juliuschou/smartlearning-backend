import { ApiProperty } from '@nestjs/swagger';

export class TeacherDetailResponseDto {
  @ApiProperty({ format: 'uuid' })
  accountId!: string;

  @ApiProperty({ enum: ['INVITED', 'ACTIVE', 'DISABLED'] })
  status!: 'INVITED' | 'ACTIVE' | 'DISABLED';

  @ApiProperty()
  name!: string;

  @ApiProperty()
  accountName!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  emailVerified!: boolean;

  @ApiProperty({ type: [String], enum: ['SYSTEM_ADMIN', 'TEACHER'] })
  roleCodes!: string[];

  @ApiProperty({ nullable: true })
  phone!: string | null;

  @ApiProperty({
    format: 'date-time',
    description: '更新版本值；PATCH 時須原樣回傳。',
  })
  updatedAt!: string;
}

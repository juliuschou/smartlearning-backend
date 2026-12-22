import { ApiProperty } from '@nestjs/swagger';
import {
  TEACHER_MANAGEABLE_ROLE_CODES,
  TeacherManageableRoleCode,
} from './update-teacher-roles.dto';

export class UpdateTeacherRolesResponseDto {
  @ApiProperty({ format: 'uuid' })
  accountId!: string;

  @ApiProperty({
    enum: TEACHER_MANAGEABLE_ROLE_CODES,
    isArray: true,
    example: ['TEACHER', 'SYSTEM_ADMIN'],
  })
  roleCodes!: TeacherManageableRoleCode[];
}

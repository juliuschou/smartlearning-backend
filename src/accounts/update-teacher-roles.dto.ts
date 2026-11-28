import { ApiProperty } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsIn } from 'class-validator';

export const TEACHER_MANAGEABLE_ROLE_CODES = [
  'SYSTEM_ADMIN',
  'TEACHER',
] as const;

export type TeacherManageableRoleCode =
  (typeof TEACHER_MANAGEABLE_ROLE_CODES)[number];

/** The complete desired role set for an existing teacher account. */
export class UpdateTeacherRolesDto {
  @ApiProperty({
    description:
      '帳號最後應持有的角色集合；V1 僅支援 SYSTEM_ADMIN 與 TEACHER。空集合會以 409 拒絕。',
    enum: TEACHER_MANAGEABLE_ROLE_CODES,
    isArray: true,
    example: ['TEACHER', 'SYSTEM_ADMIN'],
  })
  @IsArray()
  @ArrayUnique()
  @IsIn(TEACHER_MANAGEABLE_ROLE_CODES, { each: true })
  roleCodes!: TeacherManageableRoleCode[];
}

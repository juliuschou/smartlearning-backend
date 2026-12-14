import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsUUID,
  Validate,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Type } from 'class-transformer';
import { RoleCode, ROLE_CODES } from '../roles/role.dto';

export const TEACHER_BATCH_OPERATIONS = [
  'ENABLE',
  'DISABLE',
  'RESEND_INVITATION',
  'ASSIGN_ROLES',
] as const;
export type TeacherBatchOperation = (typeof TEACHER_BATCH_OPERATIONS)[number];

export class TeacherBatchItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  accountId!: string;

  @ApiProperty({
    enum: ROLE_CODES,
    isArray: true,
    required: false,
    minItems: 1,
    maxItems: 2,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @ArrayUnique()
  @IsIn(ROLE_CODES, { each: true })
  roleCodes?: RoleCode[];
}

@ValidatorConstraint({ name: 'batchItemsMatchOperation', async: false })
class BatchItemsMatchOperation implements ValidatorConstraintInterface {
  validate(items: unknown, args?: ValidationArguments): boolean {
    if (!Array.isArray(items) || !args) return false;
    const request = args.object as TeacherBatchRequestDto;
    const rolesRequired = request.operation === 'ASSIGN_ROLES';
    return items.every((value: unknown) => {
      if (typeof value !== 'object' || value === null) return false;
      const item = value as TeacherBatchItemDto;
      return rolesRequired
        ? Array.isArray(item.roleCodes) && item.roleCodes.length > 0
        : item.roleCodes === undefined;
    });
  }

  defaultMessage(args?: ValidationArguments): string {
    return args?.object &&
      (args.object as TeacherBatchRequestDto).operation === 'ASSIGN_ROLES'
      ? 'Every role-assignment item must include a non-empty roleCodes set.'
      : 'roleCodes is allowed only for ASSIGN_ROLES operations.';
  }
}

export class TeacherBatchRequestDto {
  @ApiProperty({ enum: TEACHER_BATCH_OPERATIONS })
  @IsIn(TEACHER_BATCH_OPERATIONS)
  operation!: TeacherBatchOperation;

  @ApiProperty({ type: [TeacherBatchItemDto], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: TeacherBatchItemDto) => item.accountId)
  @ValidateNested({ each: true })
  @Type(() => TeacherBatchItemDto)
  @Validate(BatchItemsMatchOperation)
  items!: TeacherBatchItemDto[];
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ROLE_CODES, RoleCode, RoleStatus } from '../roles/role.dto';
import { PERMISSION_CATALOG, PermissionModule } from './permission-catalog';

export const PERMISSION_MODULES = [
  ...new Set(PERMISSION_CATALOG.map(({ moduleCategory }) => moduleCategory)),
] as const;

export class PermissionCatalogQueryDto {
  @ApiPropertyOptional({ enum: PERMISSION_MODULES })
  @IsOptional()
  @IsIn(PERMISSION_MODULES)
  moduleCategory?: PermissionModule;
}

export class ReplaceRolePermissionsDto {
  @ApiProperty({
    type: [String],
    maxItems: 100,
    example: ['M03_READ', 'M04_READ', 'M04_WRITE'],
    description: '該角色更新後的完整權限代碼集合；空陣列代表移除全部權限。',
  })
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  permissionCodes!: string[];
}

export class PermissionCatalogEntryDto {
  @ApiProperty({ example: 'M04_WRITE' })
  permissionCode!: string;

  @ApiProperty({ example: '角色—功能對應維護' })
  name!: string;

  @ApiProperty({ example: '以完整權限集合原子更新固定角色的角色—功能對應。' })
  description!: string;

  @ApiProperty({ enum: PERMISSION_MODULES })
  moduleCategory!: PermissionModule;

  @ApiProperty({ enum: ['ENABLED', 'DISABLED'] })
  status!: RoleStatus;

  @ApiProperty({ example: true })
  assignable!: boolean;
}

export class RolePermissionMappingEntryDto extends PermissionCatalogEntryDto {
  @ApiProperty({ example: true })
  assigned!: boolean;

  @ApiProperty({ example: true })
  effective!: boolean;
}

export class RolePermissionMappingResponseDto {
  @ApiProperty({ enum: ROLE_CODES, example: 'SYSTEM_ADMIN' })
  roleCode!: RoleCode;

  @ApiProperty({ enum: ['ENABLED', 'DISABLED'], example: 'ENABLED' })
  roleStatus!: RoleStatus;

  @ApiProperty({ type: [RolePermissionMappingEntryDto] })
  permissions!: RolePermissionMappingEntryDto[];
}

import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SESSION_COOKIE_NAME } from '../auth/auth.config';
import { AuthSessionGuard } from '../auth/auth-session.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import {
  PermissionCatalogEntryDto,
  PermissionCatalogQueryDto,
  ReplaceRolePermissionsDto,
  RolePermissionMappingResponseDto,
} from './permission-management.dto';
import { PermissionManagementService } from './permission-management.service';

@ApiTags('角色—功能對應管理')
@ApiCookieAuth(SESSION_COOKIE_NAME)
@Controller('permissions')
@UseGuards(AuthSessionGuard)
export class PermissionsController {
  constructor(
    private readonly permissionService: PermissionManagementService,
  ) {}

  @Get()
  @ApiOperation({ summary: '查詢系統權限目錄' })
  @ApiResponse({ status: 200, type: PermissionCatalogEntryDto, isArray: true })
  @ApiResponse({ status: 400, description: '模組分類參數無效。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M04_READ 權限。' })
  @ApiResponse({ status: 503, description: '權限目錄服務暫時無法使用。' })
  listCatalog(
    @Query() query: PermissionCatalogQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.permissionService.listCatalog(
      query.moduleCategory,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }

  @Get('roles/:roleCode')
  @ApiOperation({ summary: '查詢固定角色完整角色—功能對應' })
  @ApiResponse({ status: 200, type: RolePermissionMappingResponseDto })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M04_READ 權限。' })
  @ApiResponse({ status: 404, description: '角色不存在或不是 V1 固定角色。' })
  @ApiResponse({ status: 503, description: '權限對應服務暫時無法使用。' })
  getRoleMapping(
    @Param('roleCode') roleCode: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.permissionService.findRoleMapping(
      roleCode,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }

  @Put('roles/:roleCode')
  @ApiOperation({
    summary: '以完整權限集合原子更新固定角色的角色—功能對應',
  })
  @ApiBody({ type: ReplaceRolePermissionsDto })
  @ApiResponse({ status: 200, type: RolePermissionMappingResponseDto })
  @ApiResponse({ status: 400, description: '權限代碼無效、重複或不可指派。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M04_WRITE 權限。' })
  @ApiResponse({ status: 404, description: '角色不存在或不是 V1 固定角色。' })
  @ApiResponse({
    status: 409,
    description: '角色停用或會移除最後管理者必要能力。',
  })
  @ApiResponse({
    status: 503,
    description: '權限更新暫時無法完成，請稍後重試。',
  })
  replaceRolePermissions(
    @Param('roleCode') roleCode: string,
    @Body() body: ReplaceRolePermissionsDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.permissionService.replaceRolePermissions(
      roleCode,
      body.permissionCodes,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }
}

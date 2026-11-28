import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiHeader,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../auth/auth.config';
import { AuthSessionGuard } from '../auth/auth-session.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import { CreateTeacherDto } from './create-teacher.dto';
import { CreateTeacherResponseDto } from './create-teacher.response.dto';
import { AccountsService } from './accounts.service';
import { UpdateTeacherRolesDto } from './update-teacher-roles.dto';
import { UpdateTeacherRolesResponseDto } from './update-teacher-roles.response.dto';
import { TeacherQueryDto } from './teacher-query.dto';
import { TeacherListResponseDto } from './teacher-list.response.dto';
import { TeacherDetailResponseDto } from './teacher-detail.response.dto';
import { UpdateTeacherDto } from './update-teacher.dto';

@ApiTags('老師帳號管理')
@ApiCookieAuth(SESSION_COOKIE_NAME)
@Controller('teachers')
@UseGuards(AuthSessionGuard)
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '查詢或搜尋老師清單' })
  @ApiQuery({ type: TeacherQueryDto })
  @ApiResponse({ status: 200, type: TeacherListResponseDto })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M03_READ 權限。' })
  @ApiResponse({ status: 400, description: '搜尋或分頁參數無效。' })
  @ApiResponse({ status: 503, description: '老師資料暫時無法查詢。' })
  listTeachers(
    @Query() query: TeacherQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.listTeachers(
      query,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }

  @Get(':accountId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '查詢老師明細' })
  @ApiResponse({ status: 200, type: TeacherDetailResponseDto })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M03_READ 權限。' })
  @ApiResponse({ status: 404, description: '老師不存在或不可檢視。' })
  @ApiResponse({ status: 503, description: '老師資料暫時無法查詢。' })
  getTeacher(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.getTeacher(
      accountId,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }

  @Patch(':accountId')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiBody({ type: UpdateTeacherDto })
  @ApiOperation({ summary: '更新老師基本資料' })
  @ApiResponse({ status: 200, type: TeacherDetailResponseDto })
  @ApiResponse({ status: 400, description: '欄位缺漏或格式不符合規則。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M03_WRITE 權限。' })
  @ApiResponse({ status: 404, description: '老師不存在或不可編輯。' })
  @ApiResponse({
    status: 409,
    description: 'Email／帳號名稱衝突或資料版本已過期。',
  })
  @ApiResponse({ status: 429, description: 'Email 驗證信寄送冷卻中。' })
  @ApiResponse({
    status: 503,
    description: '老師資料或 Email 驗證服務暫時無法使用。',
  })
  updateTeacher(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Body() body: UpdateTeacherDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.updateTeacher(
      accountId,
      body,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBody({ type: CreateTeacherDto })
  @ApiOperation({
    summary: '建立老師正式帳號（初始狀態 INVITED，並寄送啟用邀請）',
  })
  @ApiResponse({ status: 201, type: CreateTeacherResponseDto })
  @ApiResponse({ status: 400, description: '欄位缺漏或格式不符合規則。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M04 老師帳號建立權限。' })
  @ApiResponse({
    status: 409,
    description: 'Email 或帳號名稱與既有帳號重複（不分大小寫）。',
  })
  @ApiResponse({
    status: 503,
    description: '帳號服務暫時無法使用，重送不會重複建立。',
  })
  createTeacher(
    @Body() body: CreateTeacherDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.createTeacher(
      body,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Post(':accountId/reactivate')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({ summary: '重新啟用已停用老師帳號' })
  @ApiResponse({
    status: 200,
    description: '老師帳號已啟用；既有已撤銷 Session 不會恢復。',
    schema: { example: { accountId: 'account-id', status: 'ACTIVE' } },
  })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M03_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '老師不存在或不可檢視。' })
  @ApiResponse({
    status: 409,
    description: '帳號狀態不符或沒有至少一個啟用中的角色。',
  })
  @ApiResponse({ status: 503, description: '老師帳號服務暫時無法使用。' })
  reactivateTeacher(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.reactivateTeacher(
      accountId,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }

  @Post(':accountId/invitation/resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({ summary: '為已邀請老師重發啟用邀請' })
  @ApiResponse({
    status: 202,
    description: '已排入新的邀請郵件工作；舊邀請連結已失效。',
    schema: {
      example: {
        status: 'QUEUED',
        inviteExpiresAt: '2026-12-05T12:00:00.000Z',
      },
    },
  })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M03_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '老師不存在或不可檢視。' })
  @ApiResponse({ status: 409, description: '帳號狀態不允許重發邀請。' })
  @ApiResponse({
    status: 429,
    description: '帳號於過去 60 秒內已有邀請或驗證郵件寄送。',
  })
  @ApiResponse({ status: 503, description: '邀請服務暫時無法使用。' })
  resendTeacherInvitation(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.resendTeacherInvitation(
      accountId,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }

  @Post(':accountId/password-reset')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({ summary: '為老師發起安全密碼重設流程' })
  @ApiResponse({
    status: 202,
    description:
      '一律回覆相同受理訊息，不揭露目標帳號是否存在、停用或具備已驗證重設管道。',
    schema: {
      example: {
        message:
          'If the account is eligible, password reset instructions will be sent.',
      },
    },
  })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M03_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 503, description: '密碼重設服務暫時無法使用。' })
  requestTeacherPasswordReset(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.requestTeacherPasswordReset(
      accountId,
      request.auth.permissionSnapshot.permissionCodes,
    );
  }

  @Patch(':accountId/roles')
  @HttpCode(HttpStatus.OK)
  @ApiBody({ type: UpdateTeacherRolesDto })
  @ApiOperation({
    summary: '更新老師帳號角色指派（以 roleCodes 作為完整角色集合）',
    description:
      '以 roleCodes 提交完整角色集合；僅接受已啟用的 V1 固定角色，且不允許空集合。ACTIVE 帳號須保留至少一個有效角色，平台亦須保留至少一位有效系統管理者。角色異動於重新登入後生效。',
  })
  @ApiResponse({ status: 200, type: UpdateTeacherRolesResponseDto })
  @ApiResponse({
    status: 400,
    description: 'accountId 格式錯誤、roleCodes 格式錯誤或有重複值。',
  })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M03_WRITE 權限或不得自我升權。',
  })
  @ApiResponse({ status: 404, description: '帳號或角色不存在。' })
  @ApiResponse({ status: 409, description: '帳號或角色狀態不允許此角色異動。' })
  @ApiResponse({
    status: 503,
    description: '角色指派服務暫時無法使用，請稍後重試。',
  })
  replaceTeacherRoles(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Body() body: UpdateTeacherRolesDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.replaceTeacherRoles(
      accountId,
      body,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }
}

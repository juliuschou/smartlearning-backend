import {
  Body,
  Controller,
  Get,
  Headers,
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
import { TeacherActivityQueryDto } from './teacher-activity-query.dto';
import { TeacherActivityListResponseDto } from './teacher-activity.response.dto';
import { TeacherBatchRequestDto } from './teacher-batch.dto';
import { TeacherBatchResponseDto } from './teacher-batch.response.dto';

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

  @Get(':accountId/activities')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '查詢老師活動紀錄及彙總報表',
    description:
      '只回傳活動與學員統計彙總、題目答案分布及適用正確率；不回傳個別作答、學員分數或排行榜名次/分數。僅提供已公布排行榜的筆數摘要。',
  })
  @ApiQuery({ type: TeacherActivityQueryDto })
  @ApiResponse({ status: 200, type: TeacherActivityListResponseDto })
  @ApiResponse({ status: 400, description: '分頁參數無效或超出上限。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M03_READ 權限。' })
  @ApiResponse({ status: 404, description: '老師不存在或不可檢視。' })
  @ApiResponse({ status: 503, description: '老師活動摘要暫時無法查詢。' })
  listTeacherActivities(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Query() query: TeacherActivityQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.listTeacherActivities(
      accountId,
      query,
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
  @ApiResponse({
    status: 403,
    description: '不具備 M03_WRITE 老師帳號建立權限。',
  })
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

  @Post('batch')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      '同一操作者重送時沿用相同識別碼；相同內容回放原結果，不同內容回傳 409。',
  })
  @ApiBody({ type: TeacherBatchRequestDto })
  @ApiOperation({
    summary: '批次管理老師帳號（1–100 筆，全有全無）',
    description:
      '支援 ENABLE（重新啟用）、DISABLE、RESEND_INVITATION、ASSIGN_ROLES。帳號／角色異動與批次結果同一交易提交；停用涉及的活動先由 M07 逐場不可逆結束，若之後批次失敗，已結束活動保留結束狀態。邀請郵件僅排入加密 outbox。',
  })
  @ApiResponse({ status: 200, type: TeacherBatchResponseDto })
  @ApiResponse({
    status: 400,
    description: '批次大小、操作欄位或冪等識別碼不符合規則。',
  })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M03_WRITE 權限或不得自我升權。',
  })
  @ApiResponse({ status: 404, description: '老師或角色不存在。' })
  @ApiResponse({
    status: 409,
    description: '帳號狀態、角色完整性、最後管理者或冪等識別碼衝突。',
  })
  @ApiResponse({ status: 429, description: '邀請郵件仍在 60 秒寄送冷卻時間。' })
  @ApiResponse({
    status: 503,
    description: '必要帳號、活動或郵件服務暫時無法完成批次。',
  })
  executeTeacherBatch(
    @Body() body: TeacherBatchRequestDto,
    @Headers('idempotency-key') idempotencyKey: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.executeTeacherBatch(
      body,
      idempotencyKey ?? '',
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Post(':accountId/disable')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({
    summary: '停用老師帳號（刪除老師資料亦採相同停用語意）',
    description:
      '停用時原子撤銷登入 Session、待使用的一次性連結，並透過 M07 活動生命週期服務結束主持中的活動；保留活動、作答及結果歷史。',
  })
  @ApiResponse({
    status: 200,
    description: '老師帳號已停用；活動與歷史資料保留。',
    schema: {
      example: {
        accountId: 'account-id',
        status: 'DISABLED',
        endedSessionIds: [],
      },
    },
  })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M03_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '老師不存在或不可檢視。' })
  @ApiResponse({
    status: 409,
    description: '帳號狀態不符或不得停用最後一位有效系統管理者。',
  })
  @ApiResponse({
    status: 503,
    description: '停用、憑證撤銷或活動結束服務暫時無法使用。',
  })
  disableTeacher(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.disableTeacher(
      accountId,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Post(':accountId/activate')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({ summary: '直接啟用已邀請老師帳號' })
  @ApiResponse({
    status: 200,
    description: '老師狀態變更為 ACTIVE；Email 驗證及登入憑證狀態不變。',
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
    description: '帳號狀態非 INVITED 或沒有至少一個啟用中的角色。',
  })
  @ApiResponse({ status: 503, description: '老師帳號服務暫時無法使用。' })
  activateInvitedTeacher(
    @Param('accountId', new ParseUUIDPipe()) accountId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountsService.activateInvitedTeacher(
      accountId,
      request.auth.permissionSnapshot.permissionCodes,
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

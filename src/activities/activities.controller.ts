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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AuthConfig,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from '../auth/auth.config';
import { AuthSessionGuard } from '../auth/auth-session.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import {
  ActivityQueryDto,
  CreateActivityDto,
  RebuildGroupingDto,
  UpdateActivitySettingsDto,
} from './activity.dto';
import { ActivitiesService } from './activities.service';
import { TeacherRoleGuard } from './teacher-role.guard';
import {
  ActivityDetailResponseDto,
  ActivityListResponseDto,
  JoinInformationResponseDto,
} from './activity.response.dto';

@ApiTags('教學活動')
@ApiCookieAuth(SESSION_COOKIE_NAME)
@Controller('activities')
@UseGuards(AuthSessionGuard, TeacherRoleGuard)
export class ActivitiesController {
  constructor(
    private readonly service: ActivitiesService,
    private readonly authConfig: AuthConfig,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: '同一建立請求重送時使用相同值；相同 key 不同內容回覆 409。',
  })
  @ApiBody({ type: CreateActivityDto })
  @ApiOperation({ summary: '建立教學活動並以交易建立所選題庫的題目快照' })
  @ApiResponse({ status: 201, type: ActivityDetailResponseDto })
  create(
    @Body() body: CreateActivityDto,
    @Headers('Idempotency-Key') idempotencyKey: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.create(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      body,
      idempotencyKey,
    );
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiQuery({ type: ActivityQueryDto })
  @ApiOperation({ summary: '查詢主持老師自己的教學活動，預設建立時間新到舊' })
  @ApiResponse({ status: 200, type: ActivityListResponseDto })
  list(@Query() query: ActivityQueryDto, @Req() req: AuthenticatedRequest) {
    return this.service.list(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      query,
    );
  }

  @Get(':activityId')
  @HttpCode(HttpStatus.OK)
  @ApiResponse({ status: 200, type: ActivityDetailResponseDto })
  get(
    @Param('activityId', new ParseUUIDPipe()) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.get(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      id,
    );
  }

  @Patch(':activityId/settings')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiBody({ type: UpdateActivitySettingsDto })
  @ApiOperation({ summary: '更新教學活動設定與相容的分組／排行榜模式' })
  @ApiResponse({ status: 200, type: ActivityDetailResponseDto })
  update(
    @Param('activityId', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateActivitySettingsDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.update(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      id,
      body,
    );
  }

  @Post(':activityId/grouping/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({ summary: '確認 TEAM 分組並鎖定隊伍與模式' })
  @ApiResponse({ status: 200, type: ActivityDetailResponseDto })
  confirmGrouping(
    @Param('activityId', new ParseUUIDPipe()) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.confirmGrouping(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      id,
    );
  }

  @Post(':activityId/grouping/unlock-rebuild')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiBody({ type: RebuildGroupingDto })
  @ApiOperation({ summary: '首道計分題開放前明確解鎖並重建分組及相容模式' })
  @ApiResponse({ status: 200, type: ActivityDetailResponseDto })
  unlockRebuild(
    @Param('activityId', new ParseUUIDPipe()) id: string,
    @Body() body: RebuildGroupingDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.unlockAndRebuild(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      id,
      body,
    );
  }

  @Post(':activityId/join-information')
  @HttpCode(HttpStatus.CREATED)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: '重送相同加入資訊建立／輪替請求時沿用相同值。',
  })
  @ApiOperation({
    summary: '建立或輪替整組 Game PIN、QR Code／活動連結加入資訊',
  })
  @ApiResponse({ status: 201, type: JoinInformationResponseDto })
  issueJoinInformation(
    @Param('activityId', new ParseUUIDPipe()) id: string,
    @Headers('Idempotency-Key') idempotencyKey: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const baseUrl = this.authConfig.publicAppUrl;
    return this.service.manageJoinInformation(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      id,
      false,
      baseUrl,
      idempotencyKey,
    );
  }

  @Post(':activityId/join-information/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({
    summary: '撤銷整組加入資訊（PIN、QR Code 與活動連結同時失效）',
  })
  @ApiResponse({ status: 200, description: '加入資訊已撤銷。' })
  revokeJoinInformation(
    @Param('activityId', new ParseUUIDPipe()) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.manageJoinInformation(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      id,
      true,
      '',
    );
  }

  @Post(':activityId/start')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({ summary: '開始教學活動；不代表已開放題目' })
  @ApiResponse({ status: 200, type: ActivityDetailResponseDto })
  start(
    @Param('activityId', new ParseUUIDPipe()) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.start(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      id,
    );
  }

  @Post(':activityId/end')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({ summary: '結束教學活動並保留歷史結果；重複呼叫冪等成功' })
  @ApiResponse({ status: 200, type: ActivityDetailResponseDto })
  end(
    @Param('activityId', new ParseUUIDPipe()) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.end(
      req.auth.userAccountId,
      req.auth.permissionSnapshot.permissionCodes,
      id,
    );
  }
}

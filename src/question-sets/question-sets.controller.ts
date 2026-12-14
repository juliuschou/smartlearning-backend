import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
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
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../auth/auth.config';
import { AuthSessionGuard } from '../auth/auth-session.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import { CreateQuestionSetDto } from './create-question-set.dto';
import { UpdateQuestionSetDto } from './update-question-set.dto';
import {
  QuestionSetQueryDto,
  ReplaceQuestionSetTagsDto,
} from './question-set-query.dto';
import { QuestionPayloadDto } from './question.dto';
import {
  QuestionSetDetailResponseDto,
  QuestionSetListResponseDto,
} from './question-set.response.dto';
import { QuestionSetsService } from './question-sets.service';

@ApiTags('題庫管理')
@ApiCookieAuth(SESSION_COOKIE_NAME)
@Controller('question-sets')
@UseGuards(AuthSessionGuard)
export class QuestionSetsController {
  constructor(private readonly questionSetsService: QuestionSetsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiBody({ type: CreateQuestionSetDto })
  @ApiOperation({ summary: '建立題庫（名稱必填；主題與描述選填）' })
  @ApiResponse({ status: 201, type: QuestionSetDetailResponseDto })
  @ApiResponse({ status: 400, description: '欄位缺漏或格式不符合規則。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 503, description: '題庫服務暫時無法使用。' })
  createQuestionSet(
    @Body() body: CreateQuestionSetDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.createQuestionSet(
      body,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '查詢或搜尋本人題庫清單' })
  @ApiQuery({ type: QuestionSetQueryDto })
  @ApiResponse({ status: 200, type: QuestionSetListResponseDto })
  @ApiResponse({ status: 400, description: '搜尋或分頁參數無效。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M05_READ 權限。' })
  @ApiResponse({ status: 503, description: '題庫資料暫時無法查詢。' })
  listQuestionSets(
    @Query() query: QuestionSetQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.listQuestionSets(
      query,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Get(':questionSetId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '查詢本人題庫明細（含題目、選項與標籤）' })
  @ApiResponse({ status: 200, type: QuestionSetDetailResponseDto })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({ status: 403, description: '不具備 M05_READ 權限。' })
  @ApiResponse({ status: 404, description: '題庫不存在或不屬於目前老師。' })
  @ApiResponse({ status: 503, description: '題庫資料暫時無法查詢。' })
  getQuestionSet(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.getQuestionSet(
      questionSetId,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Patch(':questionSetId')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiBody({ type: UpdateQuestionSetDto })
  @ApiOperation({ summary: '更新本人題庫名稱、主題及描述' })
  @ApiResponse({ status: 200, type: QuestionSetDetailResponseDto })
  @ApiResponse({ status: 400, description: '欄位缺漏或格式不符合規則。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '題庫不存在或不屬於目前老師。' })
  @ApiResponse({
    status: 503,
    description: '題庫服務暫時無法使用，請稍後重試。',
  })
  updateQuestionSet(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Body() body: UpdateQuestionSetDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.updateQuestionSet(
      questionSetId,
      body,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Delete(':questionSetId')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({
    summary: '軟刪除本人題庫（自一般清單隱藏；可由擁有者復原）',
  })
  @ApiResponse({ status: 200, type: QuestionSetDetailResponseDto })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '題庫不存在或不屬於目前老師。' })
  @ApiResponse({
    status: 503,
    description: '題庫服務暫時無法使用，請稍後重試。',
  })
  softDeleteQuestionSet(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.softDeleteQuestionSet(
      questionSetId,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Post(':questionSetId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({ summary: '復原已軟刪除的本人題庫' })
  @ApiResponse({ status: 200, type: QuestionSetDetailResponseDto })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '題庫不存在或不屬於目前老師。' })
  @ApiResponse({
    status: 503,
    description: '題庫服務暫時無法使用，請稍後重試。',
  })
  restoreQuestionSet(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.restoreQuestionSet(
      questionSetId,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Post(':questionSetId/copy')
  @HttpCode(HttpStatus.CREATED)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({
    summary: '複製本人題庫（含題目、選項與標籤；副本名稱加「（副本）」）',
  })
  @ApiResponse({ status: 201, type: QuestionSetDetailResponseDto })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '題庫不存在或不屬於目前老師。' })
  @ApiResponse({
    status: 503,
    description: '題庫服務暫時無法使用，請稍後重試。',
  })
  copyQuestionSet(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.copyQuestionSet(
      questionSetId,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Put(':questionSetId/tags')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiBody({ type: ReplaceQuestionSetTagsDto })
  @ApiOperation({
    summary: '以完整標籤集合原子重設本人題庫標籤',
    description:
      'tags 為完整集合；去首尾空白、不分大小寫去重後原子重設；標籤僅供本人題庫使用。',
  })
  @ApiResponse({ status: 200, type: QuestionSetDetailResponseDto })
  @ApiResponse({ status: 400, description: '標籤集合格式不符合規則。' })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '題庫不存在或不屬於目前老師。' })
  @ApiResponse({
    status: 503,
    description: '題庫服務暫時無法使用，請稍後重試。',
  })
  replaceQuestionSetTags(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Body() body: ReplaceQuestionSetTagsDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.replaceQuestionSetTags(
      questionSetId,
      body,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Post(':questionSetId/questions')
  @HttpCode(HttpStatus.CREATED)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiBody({ type: QuestionPayloadDto })
  @ApiOperation({
    summary: '新增題目至本人題庫（題幹必填；題型及選項規則依契約驗證）',
  })
  @ApiResponse({ status: 201, type: QuestionSetDetailResponseDto })
  @ApiResponse({
    status: 400,
    description: '題幹缺漏、選項或正解規則不符合題型契約。',
  })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({ status: 404, description: '題庫不存在或不屬於目前老師。' })
  @ApiResponse({
    status: 503,
    description: '題庫服務暫時無法使用，請稍後重試。',
  })
  createQuestion(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Body() body: QuestionPayloadDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.createQuestion(
      questionSetId,
      body,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Patch(':questionSetId/questions/:questionId')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiBody({ type: QuestionPayloadDto })
  @ApiOperation({
    summary: '整題取代本人題庫內的題目（題幹、題型、選項與正確答案一次提交）',
  })
  @ApiResponse({ status: 200, type: QuestionSetDetailResponseDto })
  @ApiResponse({
    status: 400,
    description: '題幹缺漏、選項或正解規則不符合題型契約。',
  })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({
    status: 404,
    description: '題庫或題目不存在或不屬於目前老師。',
  })
  @ApiResponse({
    status: 503,
    description: '題庫服務暫時無法使用，請稍後重試。',
  })
  replaceQuestion(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Param('questionId', new ParseUUIDPipe()) questionId: string,
    @Body() body: QuestionPayloadDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.replaceQuestion(
      questionSetId,
      questionId,
      body,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }

  @Delete(':questionSetId/questions/:questionId')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: CSRF_HEADER_NAME, required: true })
  @ApiOperation({
    summary: '刪除本人題庫內的題目（在題庫範圍內重排其後題目；活動快照不變）',
  })
  @ApiResponse({ status: 200, type: QuestionSetDetailResponseDto })
  @ApiResponse({ status: 401, description: '尚未登入或登入 Session 已失效。' })
  @ApiResponse({
    status: 403,
    description: '不具備 M05_WRITE 權限或 CSRF 驗證失敗。',
  })
  @ApiResponse({
    status: 404,
    description: '題庫或題目不存在或不屬於目前老師。',
  })
  @ApiResponse({
    status: 503,
    description: '題庫服務暫時無法使用，請稍後重試。',
  })
  deleteQuestion(
    @Param('questionSetId', new ParseUUIDPipe()) questionSetId: string,
    @Param('questionId', new ParseUUIDPipe()) questionId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.questionSetsService.deleteQuestion(
      questionSetId,
      questionId,
      request.auth.permissionSnapshot.permissionCodes,
      request.auth.userAccountId,
    );
  }
}

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MODULE_PERMISSION_CODES } from '../permissions/permission-action-map';
import { ActivitiesRepository } from './activities.repository';
import {
  ActivityIdempotencyConflictError,
  ActivityNotFoundError,
  ActivityQuestionSetNotFoundError,
  ActivityStateConflictError,
  ActivityValidationError,
} from './activity.errors';
import {
  GroupingMode,
  LeaderboardMode,
  type ActivityQueryDto,
  type CreateActivityDto,
  type RebuildGroupingDto,
  type UpdateActivitySettingsDto,
} from './activity.dto';

@Injectable()
export class ActivitiesService {
  private readonly logger = new Logger(ActivitiesService.name);
  constructor(private readonly repository: ActivitiesRepository) {}

  create(
    hostId: string,
    permissions: string[],
    input: CreateActivityDto,
    idempotencyKey: string,
  ) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_WRITE);
    if (!input.title?.trim())
      throw this.badRequest(
        'M06_ACTIVITY_TITLE_REQUIRED',
        'Activity title is required.',
      );
    if (
      typeof idempotencyKey !== 'string' ||
      !/^\S{1,128}$/.test(idempotencyKey)
    ) {
      throw this.badRequest(
        'M06_IDEMPOTENCY_KEY_REQUIRED',
        'Provide a non-empty Idempotency-Key of at most 128 characters.',
      );
    }
    if (
      input.questionSetId &&
      !permissions.includes(MODULE_PERMISSION_CODES.M05_READ)
    ) {
      throw new ForbiddenException({
        code: 'M05_PERMISSION_REQUIRED',
        message:
          'The M05_READ permission is required to select a question bank.',
      });
    }
    return this.run(() =>
      this.repository.create(hostId, input, idempotencyKey),
    );
  }

  list(hostId: string, permissions: string[], query: ActivityQueryDto) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_READ);
    const offset = (query.page - 1) * query.limit;
    if (!Number.isSafeInteger(offset))
      throw this.badRequest(
        'M06_PAGE_OFFSET_OUT_OF_RANGE',
        'The requested activity page offset is out of range.',
      );
    return this.run(() => this.repository.list(hostId, query));
  }

  get(hostId: string, permissions: string[], activityId: string) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_READ);
    return this.run(() => this.repository.get(hostId, activityId));
  }

  update(
    hostId: string,
    permissions: string[],
    activityId: string,
    input: UpdateActivitySettingsDto,
  ) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_WRITE);
    if (!Object.keys(input).length)
      throw this.badRequest(
        'M06_UPDATE_EMPTY',
        'Provide at least one activity setting.',
      );
    if (input.title !== undefined && !input.title.trim())
      throw this.badRequest(
        'M06_ACTIVITY_TITLE_REQUIRED',
        'Activity title is required.',
      );
    return this.run(() =>
      this.repository.updateSettings(hostId, activityId, input),
    );
  }

  confirmGrouping(hostId: string, permissions: string[], activityId: string) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_WRITE);
    return this.run(() => this.repository.confirmGrouping(hostId, activityId));
  }

  unlockAndRebuild(
    hostId: string,
    permissions: string[],
    activityId: string,
    input: RebuildGroupingDto,
  ) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_WRITE);
    const groupingMode = input.groupingMode ?? GroupingMode.TEAM;
    const leaderboardMode = input.leaderboardMode ?? LeaderboardMode.NONE;
    if (!(
      (groupingMode === 'INDIVIDUAL' &&
        ['NONE', 'INDIVIDUAL'].includes(leaderboardMode)) ||
      (groupingMode === 'TEAM' && ['NONE', 'TEAM'].includes(leaderboardMode))
    )) {
      throw this.badRequest(
        'M06_MODE_COMBINATION_INVALID',
        'The groupingMode and leaderboardMode combination is not supported.',
      );
    }
    if (
      groupingMode === 'TEAM' &&
      (!input.teamNames ||
        input.teamNames.length < 2 ||
        input.teamNames.length > 10 ||
        input.teamNames.some(
          (name) => !name.trim() || name.trim().length > 30,
        ) ||
        new Set(input.teamNames.map((name) => name.trim().toLocaleLowerCase()))
          .size !== input.teamNames.length)
    ) {
      throw this.badRequest(
        'M06_TEAM_NAMES_INVALID',
        'Provide 2 to 10 unique non-empty team names.',
      );
    }
    if (groupingMode === 'INDIVIDUAL' && input.teamNames?.length) {
      throw this.badRequest(
        'M06_TEAM_NAMES_INVALID',
        'teamNames are not supported in INDIVIDUAL grouping mode.',
      );
    }
    return this.run(() =>
      this.repository.unlockAndRebuild(hostId, activityId, {
        groupingMode,
        leaderboardMode,
        teamNames: input.teamNames ?? [],
      }),
    );
  }

  manageJoinInformation(
    hostId: string,
    permissions: string[],
    activityId: string,
    revoke: boolean,
    baseUrl: string,
    idempotencyKey?: string,
  ) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_WRITE);
    if (
      !revoke &&
      (typeof idempotencyKey !== 'string' ||
        !/^\S{1,128}$/.test(idempotencyKey))
    ) {
      throw this.badRequest(
        'M06_IDEMPOTENCY_KEY_REQUIRED',
        'Provide a non-empty Idempotency-Key of at most 128 characters.',
      );
    }
    return this.run(() =>
      this.repository.manageJoinInformation(
        hostId,
        activityId,
        revoke,
        baseUrl,
        idempotencyKey,
      ),
    );
  }

  start(hostId: string, permissions: string[], activityId: string) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_WRITE);
    return this.run(() => this.repository.start(hostId, activityId));
  }

  end(hostId: string, permissions: string[], activityId: string) {
    this.require(permissions, MODULE_PERMISSION_CODES.M06_WRITE);
    return this.run(() => this.repository.end(hostId, activityId));
  }

  private require(permissions: string[], permission: string) {
    if (!permissions.includes(permission))
      throw new ForbiddenException({
        code: 'M06_PERMISSION_REQUIRED',
        message: `The ${permission} permission is required.`,
      });
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ActivityNotFoundError)
        throw new NotFoundException({
          code: 'M06_ACTIVITY_NOT_FOUND',
          message: 'Activity not found within the caller hosting scope.',
        });
      if (error instanceof ActivityQuestionSetNotFoundError)
        throw new NotFoundException({
          code: 'M06_QUESTION_SET_NOT_FOUND',
          message: 'Question bank not found within the caller ownership scope.',
        });
      if (error instanceof ActivityValidationError)
        throw new BadRequestException({
          code: 'M06_VALIDATION_FAILED',
          message: error.message,
        });
      if (error instanceof ActivityIdempotencyConflictError)
        throw new ConflictException({
          code: 'M06_IDEMPOTENCY_KEY_CONFLICT',
          message:
            'The Idempotency-Key has already been used for a different activity request.',
        });
      if (error instanceof ActivityStateConflictError)
        throw new ConflictException({
          code: 'M06_ACTIVITY_STATE_CONFLICT',
          message: 'The activity state does not allow this operation.',
        });
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      )
        throw error;
      this.logger.error('Teaching activity operation failed.');
      throw new ServiceUnavailableException({
        code: 'M06_SERVICE_UNAVAILABLE',
        message:
          'Teaching activity service is temporarily unavailable, please retry.',
      });
    }
  }

  private badRequest(code: string, message: string) {
    return new BadRequestException({ code, message });
  }
}

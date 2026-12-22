import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ActivitiesRepository } from './activities.repository';
import { ActivitiesService } from './activities.service';
import {
  ActivityIdempotencyConflictError,
  ActivityNotFoundError,
  ActivityStateConflictError,
} from './activity.errors';
import {
  ActivityQueryDto,
  CreateActivityDto,
  GroupingMode,
  LeaderboardMode,
} from './activity.dto';

describe('ActivitiesService', () => {
  const hostId = '00000000-0000-4000-8000-000000000001';
  const activityId = '00000000-0000-4000-8000-000000000002';
  let service: ActivitiesService;
  let repository: Record<string, jest.Mock>;

  beforeEach(async () => {
    repository = {
      create: jest.fn().mockResolvedValue({ activityId }),
      list: jest.fn().mockResolvedValue({ items: [] }),
      get: jest.fn().mockResolvedValue({ activityId }),
      updateSettings: jest.fn().mockResolvedValue({ activityId }),
      confirmGrouping: jest.fn().mockResolvedValue({ activityId }),
      unlockAndRebuild: jest.fn().mockResolvedValue({ activityId }),
      manageJoinInformation: jest.fn().mockResolvedValue({ gamePin: '000012' }),
      start: jest.fn().mockResolvedValue({ activityId }),
      end: jest.fn().mockResolvedValue({ activityId }),
    };
    const module = await Test.createTestingModule({
      providers: [
        ActivitiesService,
        { provide: ActivitiesRepository, useValue: repository },
      ],
    }).compile();
    service = module.get(ActivitiesService);
  });

  it('requires M06_WRITE before creating an activity', () => {
    expect(() =>
      service.create(hostId, [], new CreateActivityDto(), 'key-1'),
    ).toThrow(ForbiddenException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('rejects an empty title before writing', () => {
    expect(() =>
      service.create(
        hostId,
        ['M06_WRITE'],
        {
          title: '  ',
        } as CreateActivityDto,
        'key-1',
      ),
    ).toThrow(BadRequestException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('requires a valid idempotency key for activity creation', () => {
    expect(() =>
      service.create(hostId, ['M06_WRITE'], { title: 'Activity' }, ''),
    ).toThrow(BadRequestException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('requires M05_READ to select a question bank', () => {
    expect(() =>
      service.create(
        hostId,
        ['M06_WRITE'],
        {
          title: 'Activity',
          questionSetId: '00000000-0000-4000-8000-000000000003',
        },
        'key-1',
      ),
    ).toThrow(ForbiddenException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('allows question-bank selection only when both module permissions exist', async () => {
    await service.create(
      hostId,
      ['M06_WRITE', 'M05_READ'],
      {
        title: 'Activity',
        questionSetId: '00000000-0000-4000-8000-000000000003',
      },
      'key-1',
    );
    expect(repository.create).toHaveBeenCalledWith(
      hostId,
      expect.objectContaining({
        questionSetId: '00000000-0000-4000-8000-000000000003',
      }),
      'key-1',
    );
  });

  it('requires M06_READ to list activities', () => {
    expect(() => service.list(hostId, [], new ActivityQueryDto())).toThrow(
      ForbiddenException,
    );
  });

  it('rejects blank titles in activity updates before writing', () => {
    expect(() =>
      service.update(hostId, ['M06_WRITE'], activityId, {
        title: '   ',
      } as never),
    ).toThrow(BadRequestException);
    expect(repository.updateSettings).not.toHaveBeenCalled();
  });

  it('rejects unsupported grouping and leaderboard combinations before writing', () => {
    expect(() =>
      service.unlockAndRebuild(hostId, ['M06_WRITE'], activityId, {
        groupingMode: GroupingMode.TEAM,
        leaderboardMode: LeaderboardMode.INDIVIDUAL,
        teamNames: ['Blue', 'Red'],
      }),
    ).toThrow(BadRequestException);
    expect(repository.unlockAndRebuild).not.toHaveBeenCalled();
  });

  it('rejects invalid team names before writing', () => {
    expect(() =>
      service.unlockAndRebuild(hostId, ['M06_WRITE'], activityId, {
        groupingMode: GroupingMode.TEAM,
        leaderboardMode: LeaderboardMode.TEAM,
        teamNames: ['a'.repeat(31), 'Red'],
      }),
    ).toThrow(BadRequestException);
    expect(repository.unlockAndRebuild).not.toHaveBeenCalled();
  });

  it('requires an idempotency key when issuing join information', () => {
    expect(() =>
      service.manageJoinInformation(
        hostId,
        ['M06_WRITE'],
        activityId,
        false,
        'https://app.example',
      ),
    ).toThrow(BadRequestException);
    expect(repository.manageJoinInformation).not.toHaveBeenCalled();
  });

  it('maps a missing owned activity to not found', async () => {
    repository.get.mockRejectedValue(new ActivityNotFoundError());
    await expect(service.get(hostId, ['M06_READ'], activityId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('maps idempotency key reuse with different content to conflict', async () => {
    repository.create.mockRejectedValue(new ActivityIdempotencyConflictError());
    await expect(
      service.create(hostId, ['M06_WRITE'], { title: 'Activity' }, 'same-key'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'M06_IDEMPOTENCY_KEY_CONFLICT',
      }),
    });
  });

  it('maps a lifecycle conflict without exposing storage errors', async () => {
    repository.end.mockRejectedValue(new ActivityStateConflictError());
    await expect(
      service.end(hostId, ['M06_WRITE'], activityId),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'M06_ACTIVITY_STATE_CONFLICT',
      }),
    });
  });

  it('routes authorized start and end operations to the scoped repository', async () => {
    await service.start(hostId, ['M06_WRITE'], activityId);
    await service.end(hostId, ['M06_WRITE'], activityId);
    expect(repository.start).toHaveBeenCalledWith(hostId, activityId);
    expect(repository.end).toHaveBeenCalledWith(hostId, activityId);
  });
});

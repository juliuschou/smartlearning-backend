import type { AuthConfig } from '../auth/auth.config';
import { ActivitiesController } from './activities.controller';
import type { ActivitiesService } from './activities.service';
import type { AuthenticatedRequest } from '../auth/auth.types';

describe('ActivitiesController join information configuration', () => {
  const service = {
    manageJoinInformation: jest.fn(),
  } as unknown as ActivitiesService;
  const authConfig = {
    get publicAppUrl() {
      const value = process.env.PUBLIC_APP_URL?.trim();
      if (!value) throw new Error('PUBLIC_APP_URL must be configured.');
      return value;
    },
  } as AuthConfig;
  const controller = new ActivitiesController(service, authConfig);
  const request = {
    auth: {
      userAccountId: '00000000-0000-4000-8000-000000000001',
      permissionSnapshot: { permissionCodes: ['M06_WRITE'] },
    },
  } as unknown as AuthenticatedRequest;
  const activityId = '00000000-0000-4000-8000-000000000002';
  const original = process.env.PUBLIC_APP_URL;

  afterEach(() => {
    if (original === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = original;
    jest.restoreAllMocks();
  });

  it('passes the configured base URL through to the service', () => {
    process.env.PUBLIC_APP_URL = 'https://app.example.test';
    (service.manageJoinInformation as jest.Mock).mockResolvedValue({
      gamePin: '012345',
    });

    controller.issueJoinInformation(activityId, 'key-1', request);

    expect(service.manageJoinInformation).toHaveBeenCalledWith(
      request.auth.userAccountId,
      ['M06_WRITE'],
      activityId,
      false,
      'https://app.example.test',
      'key-1',
    );
  });
});

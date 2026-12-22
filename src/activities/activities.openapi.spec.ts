import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ActivitiesController } from './activities.controller';
import { ActivitiesService } from './activities.service';
import { AuthSessionGuard } from '../auth/auth-session.guard';
import { AuthConfig } from '../auth/auth.config';
import { AuthService } from '../auth/auth.service';
import { TeacherRoleGuard } from './teacher-role.guard';

describe('ActivitiesController OpenAPI contract', () => {
  it('documents the implemented M06 routes without connecting to a database', async () => {
    const module = await Test.createTestingModule({
      controllers: [ActivitiesController],
      providers: [
        { provide: ActivitiesService, useValue: {} },
        { provide: AuthConfig, useValue: { sessionCookieName: 'sl_session' } },
        { provide: AuthService, useValue: { validateSession: jest.fn() } },
        { provide: AuthSessionGuard, useValue: { canActivate: () => true } },
        { provide: TeacherRoleGuard, useValue: { canActivate: () => true } },
      ],
    }).compile();
    const app = module.createNestApplication();
    try {
      await app.init();
      const document = SwaggerModule.createDocument(
        app,
        new DocumentBuilder()
          .setTitle('M06 contract test')
          .setVersion('0.0.1')
          .build(),
      );

      expect(document.paths['/activities']?.get).toBeDefined();
      expect(document.paths['/activities']?.post).toBeDefined();
      expect(
        document.paths['/activities/{activityId}/settings']?.patch,
      ).toBeDefined();
      expect(
        document.paths['/activities/{activityId}/grouping/confirm']?.post,
      ).toBeDefined();
      expect(
        document.paths['/activities/{activityId}/grouping/unlock-rebuild']
          ?.post,
      ).toBeDefined();
      expect(
        document.paths['/activities/{activityId}/join-information']?.post,
      ).toBeDefined();
      expect(
        document.paths['/activities/{activityId}/join-information/revoke']
          ?.post,
      ).toBeDefined();
      expect(
        document.paths['/activities/{activityId}/start']?.post,
      ).toBeDefined();
      expect(
        document.paths['/activities/{activityId}/end']?.post,
      ).toBeDefined();
      expect(
        document.paths[
          '/activities/{activityId}/scoring/first-question-opened'
        ],
      ).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('exposes hasJoinInformation on the list and detail schemas', async () => {
    const module = await Test.createTestingModule({
      controllers: [ActivitiesController],
      providers: [
        { provide: ActivitiesService, useValue: {} },
        { provide: AuthConfig, useValue: { sessionCookieName: 'sl_session' } },
        { provide: AuthService, useValue: { validateSession: jest.fn() } },
        { provide: AuthSessionGuard, useValue: { canActivate: () => true } },
        { provide: TeacherRoleGuard, useValue: { canActivate: () => true } },
      ],
    }).compile();
    const app = module.createNestApplication();
    try {
      await app.init();
      const document = SwaggerModule.createDocument(
        app,
        new DocumentBuilder().setTitle('M06 contract test').build(),
      );
      const schemas = document.components?.schemas ?? {};
      const activitySchema = JSON.stringify(schemas.ActivityResponseDto ?? {});
      expect(activitySchema).toContain('hasJoinInformation');
      expect(document.paths['/activities']?.get).toBeDefined();
    } finally {
      await app.close();
    }
  });
});

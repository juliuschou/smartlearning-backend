import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthConfig } from '../src/auth/auth.config';
import { PrismaService } from '../src/database/prisma.service';
import integrationTarget from '../tools/test-db/assert-integration-ready.cjs';

const { assertIntegrationReady } = integrationTarget as {
  assertIntegrationReady: (runId: string) => Promise<{
    runId: string;
    database: string;
    schema: string;
  }>;
};

type AccountFixture = { id: string; email: string };
type Fixture = {
  admin: AccountFixture;
  secondAdmin: AccountFixture;
  teacher: AccountFixture;
  password: string;
  passwordHash: string;
  accountIds: string[];
};

describe('M03-09 teacher account role assignment on disposable test database', () => {
  let app: Awaited<ReturnType<typeof createApplication>> | undefined;
  let prisma: PrismaService['client'] | undefined;
  let fixture: Fixture | undefined;
  let origin: string;

  async function createApplication() {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const application = module.createNestApplication();
    application.use(cookieParser());
    application.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await application.init();
    return application;
  }

  beforeAll(async () => {
    const runId = process.env.TEST_DB_RUN_ID;
    if (!runId) {
      throw new Error(
        'Set TEST_DB_RUN_ID to the explicit fresh test database run ID.',
      );
    }
    const verified = await assertIntegrationReady(runId);
    if (
      verified.database !== 'smartlearning_test' ||
      verified.schema !== 'app'
    ) {
      throw new Error(
        'Integration DB identity verification returned an unexpected target.',
      );
    }

    app = await createApplication();
    const config = app.get(AuthConfig);
    const configuredOrigin = config.allowedOrigins.values().next().value;
    if (!configuredOrigin) {
      throw new Error(
        'The test configuration must contain an exact CORS_ORIGIN.',
      );
    }
    origin = configuredOrigin;
    prisma = app.get(PrismaService).client;
    fixture = await createFixture(prisma);
  });

  afterAll(async () => {
    let cleanupError: unknown;
    try {
      if (prisma && fixture) await removeFixture(prisma, fixture);
    } catch (error) {
      cleanupError = error;
    } finally {
      await app?.close();
    }
    if (cleanupError) throw cleanupError;
  });

  async function loginAs(
    client: ReturnType<typeof request.agent>,
    email: string,
  ): Promise<string> {
    const csrf = await client.get('/auth/csrf').expect(200);
    const login = await client
      .post('/auth/login')
      .set('Origin', origin)
      .set('x-csrf-token', csrf.body.csrfToken as string)
      .send({ email, password: fixture!.password })
      .expect(200);
    return login.body.csrfToken as string;
  }

  function patchRoles(
    client: ReturnType<typeof request.agent>,
    csrfToken: string,
    accountId: string,
    roleCodes: string[],
  ) {
    return client
      .patch(`/teachers/${accountId}/roles`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ roleCodes });
  }

  function putRolePermissions(
    client: ReturnType<typeof request.agent>,
    csrfToken: string,
    roleCode: 'SYSTEM_ADMIN' | 'TEACHER',
    permissionCodes: string[],
  ) {
    return client
      .put(`/permissions/roles/${roleCode}`)
      .set('Origin', origin)
      .set('x-csrf-token', csrfToken)
      .send({ permissionCodes });
  }

  async function createTarget(
    status: 'ACTIVE' | 'DISABLED' | 'INVITED' = 'ACTIVE',
    roleCodes: Array<'SYSTEM_ADMIN' | 'TEACHER'> = ['TEACHER'],
  ): Promise<AccountFixture> {
    if (!prisma || !fixture)
      throw new Error('Integration setup did not complete.');
    const account = await createAccount(
      prisma,
      fixture.passwordHash,
      'target',
      status,
      roleCodes,
    );
    fixture.accountIds.push(account.id);
    return account;
  }

  it('replaces the role set, records the assigning actor, and safely accepts retries', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const target = await createTarget();
    const client = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(client, fixture.admin.email);

    const payload = ['TEACHER', 'SYSTEM_ADMIN'];
    const first = await patchRoles(
      client,
      csrfToken,
      target.id,
      payload,
    ).expect(200);
    expect(first.body).toEqual({
      accountId: target.id,
      roleCodes: ['SYSTEM_ADMIN', 'TEACHER'],
    });

    const assignments = await prisma.user_role.findMany({
      where: { user_account_id: target.id },
      include: { role: true },
    });
    expect(assignments.map((row) => row.role.role_code).sort()).toEqual(
      payload.slice().sort(),
    );
    expect(
      assignments.find((row) => row.role.role_code === 'SYSTEM_ADMIN')
        ?.assigned_by,
    ).toBe(fixture.admin.id);

    await patchRoles(client, csrfToken, target.id, payload).expect(200);
    expect(
      await prisma.user_role.count({ where: { user_account_id: target.id } }),
    ).toBe(2);

    await patchRoles(client, csrfToken, target.id, ['TEACHER']).expect(200);
    expect(
      await prisma.user_role.findMany({
        where: { user_account_id: target.id },
        include: { role: true },
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: expect.objectContaining({ role_code: 'TEACHER' }),
        }),
      ]),
    );
    expect(
      await prisma.user_role.count({ where: { user_account_id: target.id } }),
    ).toBe(1);
  });

  it('allows an invited teacher account to receive its role set', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const target = await createTarget('INVITED');
    const client = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(client, fixture.admin.email);

    const response = await patchRoles(client, csrfToken, target.id, [
      'TEACHER',
      'SYSTEM_ADMIN',
    ]).expect(200);
    expect(response.body).toEqual({
      accountId: target.id,
      roleCodes: ['SYSTEM_ADMIN', 'TEACHER'],
    });
    expect(
      (
        await prisma.user_account.findUniqueOrThrow({
          where: { id: target.id },
        })
      ).status,
    ).toBe('INVITED');
    expect(
      await prisma.user_role.count({ where: { user_account_id: target.id } }),
    ).toBe(2);
    const beforeEmptyReplacement = await prisma.user_role.findMany({
      where: { user_account_id: target.id },
      select: { role_id: true, assigned_by: true },
    });
    const emptyReplacement = await patchRoles(
      client,
      csrfToken,
      target.id,
      [],
    ).expect(409);
    expect(emptyReplacement.body.code).toBe('ACCOUNT_REQUIRES_EFFECTIVE_ROLE');
    expect(
      await prisma.user_role.findMany({
        where: { user_account_id: target.id },
        select: { role_id: true, assigned_by: true },
      }),
    ).toEqual(beforeEmptyReplacement);
  });

  it('returns not found for an unknown account without changing role assignments', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const client = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(client, fixture.admin.email);
    const unknownAccountId = randomUUID();

    const response = await patchRoles(client, csrfToken, unknownAccountId, [
      'TEACHER',
    ]).expect(404);
    expect(response.body.code).toBe('ACCOUNT_NOT_FOUND');
    expect(
      await prisma.user_account.findUnique({ where: { id: unknownAccountId } }),
    ).toBeNull();
  });

  it('rejects an unknown role code without changing existing assignments', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const target = await createTarget();
    const client = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(client, fixture.admin.email);
    const before = await prisma.user_role.findMany({
      where: { user_account_id: target.id },
      select: { role_id: true, assigned_by: true },
    });

    await patchRoles(client, csrfToken, target.id, ['CUSTOM_ROLE']).expect(400);
    expect(
      await prisma.user_role.findMany({
        where: { user_account_id: target.id },
        select: { role_id: true, assigned_by: true },
      }),
    ).toEqual(before);
  });

  it('rejects removing an active account’s final effective role', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const target = await createTarget();
    const client = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(client, fixture.admin.email);
    const before = await prisma.user_role.findMany({
      where: { user_account_id: target.id },
      select: { role_id: true, assigned_by: true },
    });

    const response = await patchRoles(client, csrfToken, target.id, []).expect(
      409,
    );
    expect(response.body.code).toBe('ACCOUNT_REQUIRES_EFFECTIVE_ROLE');
    expect(
      await prisma.user_role.findMany({
        where: { user_account_id: target.id },
        select: { role_id: true, assigned_by: true },
      }),
    ).toEqual(before);
    expect(
      (
        await prisma.user_account.findUniqueOrThrow({
          where: { id: target.id },
        })
      ).status,
    ).toBe('ACTIVE');
  });

  it('serializes concurrent self-demotions so one effective SYSTEM_ADMIN remains', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const adminClient = request.agent(app.getHttpServer());
    const secondAdminClient = request.agent(app.getHttpServer());
    const adminCsrf = await loginAs(adminClient, fixture.admin.email);
    const secondAdminCsrf = await loginAs(
      secondAdminClient,
      fixture.secondAdmin.email,
    );

    const outcomes = await Promise.all([
      patchRoles(adminClient, adminCsrf, fixture.admin.id, ['TEACHER']).then(
        (response) => response,
      ),
      patchRoles(secondAdminClient, secondAdminCsrf, fixture.secondAdmin.id, [
        'TEACHER',
      ]).then((response) => response),
    ]);
    expect(outcomes.filter((response) => response.status === 200)).toHaveLength(
      1,
    );
    expect(
      outcomes.every((response) => [200, 409, 503].includes(response.status)),
    ).toBe(true);

    const activeAccounts = await prisma.user_account.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    const activeAssignments = await prisma.user_role.findMany({
      where: {
        user_account_id: { in: activeAccounts.map((account) => account.id) },
      },
      include: { role: true },
    });
    const effectiveAdminIds = new Set(
      activeAssignments
        .filter(
          (row) =>
            row.role.role_code === 'SYSTEM_ADMIN' &&
            row.role.status === 'ENABLED',
        )
        .map((row) => row.user_account_id),
    );
    expect(effectiveAdminIds.size).toBe(1);

    const demotedAccountId = [fixture.admin.id, fixture.secondAdmin.id].find(
      (id) => !effectiveAdminIds.has(id),
    );
    if (!demotedAccountId)
      throw new Error(
        'Concurrent operation did not identify the demoted account.',
      );
    const remainingAdminClient =
      demotedAccountId === fixture.admin.id ? secondAdminClient : adminClient;
    const remainingAdminCsrf =
      demotedAccountId === fixture.admin.id ? secondAdminCsrf : adminCsrf;
    await patchRoles(
      remainingAdminClient,
      remainingAdminCsrf,
      demotedAccountId,
      ['SYSTEM_ADMIN', 'TEACHER'],
    ).expect(200);
  });

  it('rejects removing the final effective SYSTEM_ADMIN without a partial role change', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const adminClient = request.agent(app.getHttpServer());
    const adminCsrf = await loginAs(adminClient, fixture.admin.email);
    // Remove the second admin first; the fixture admin is then the sole effective administrator.
    const secondAdminTarget = await prisma.user_role.findMany({
      where: { user_account_id: fixture.secondAdmin.id },
      include: { role: true },
    });
    expect(secondAdminTarget.map((row) => row.role.role_code)).toContain(
      'SYSTEM_ADMIN',
    );
    await patchRoles(adminClient, adminCsrf, fixture.secondAdmin.id, [
      'TEACHER',
    ]).expect(200);

    try {
      const before = await prisma.user_role.findMany({
        where: { user_account_id: fixture.admin.id },
        select: { role_id: true, assigned_by: true },
      });
      const response = await patchRoles(
        adminClient,
        adminCsrf,
        fixture.admin.id,
        ['TEACHER'],
      ).expect(409);
      expect(response.body.code).toBe('LAST_EFFECTIVE_SYSTEM_ADMIN_REQUIRED');
      expect(
        await prisma.user_role.findMany({
          where: { user_account_id: fixture.admin.id },
          select: { role_id: true, assigned_by: true },
        }),
      ).toEqual(before);
    } finally {
      // Restore the fixture baseline so this case cannot affect later scenarios.
      await patchRoles(adminClient, adminCsrf, fixture.secondAdmin.id, [
        'SYSTEM_ADMIN',
      ]).expect(200);
    }
  });

  it('prevents self-promotion even when an existing permission snapshot remains valid', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const client = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(client, fixture.secondAdmin.email);

    // The first administrator remains, so demoting this actor is a valid change.
    await patchRoles(client, csrfToken, fixture.secondAdmin.id, [
      'TEACHER',
    ]).expect(200);
    const before = await prisma.user_role.findMany({
      where: { user_account_id: fixture.secondAdmin.id },
      include: { role: true },
    });
    const response = await patchRoles(
      client,
      csrfToken,
      fixture.secondAdmin.id,
      ['TEACHER', 'SYSTEM_ADMIN'],
    ).expect(403);
    expect(response.body.code).toBe('SELF_ROLE_ESCALATION_FORBIDDEN');
    expect(
      await prisma.user_role.findMany({
        where: { user_account_id: fixture.secondAdmin.id },
        include: { role: true },
      }),
    ).toEqual(before);
    const adminClient = request.agent(app.getHttpServer());
    const adminCsrf = await loginAs(adminClient, fixture.admin.email);
    await patchRoles(adminClient, adminCsrf, fixture.secondAdmin.id, [
      'SYSTEM_ADMIN',
    ]).expect(200);
  });

  it('rejects role changes for a disabled account without changing assignments', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const target = await createTarget('DISABLED');
    const client = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(client, fixture.admin.email);
    const before = await prisma.user_role.findMany({
      where: { user_account_id: target.id },
      select: { role_id: true, assigned_by: true },
    });

    const response = await patchRoles(client, csrfToken, target.id, [
      'TEACHER',
      'SYSTEM_ADMIN',
    ]).expect(409);
    expect(response.body.code).toBe('DISABLED_ACCOUNT_ROLE_CHANGE');
    expect(
      await prisma.user_role.findMany({
        where: { user_account_id: target.id },
        select: { role_id: true, assigned_by: true },
      }),
    ).toEqual(before);
  });

  it('manages the M04 catalog and complete role mapping without refreshing existing snapshots', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');

    const adminClient = request.agent(app.getHttpServer());
    const adminCsrf = await loginAs(adminClient, fixture.admin.email);
    const teacherClient = request.agent(app.getHttpServer());
    await loginAs(teacherClient, fixture.teacher.email);

    const teacherRole = await prisma.role.findUniqueOrThrow({
      where: { role_code: 'TEACHER' },
      select: { id: true },
    });
    const originalPermissions = await prisma.role_permission.findMany({
      where: { role_id: teacherRole.id },
      include: { permission: true },
    });
    const originalCodes = originalPermissions.map(
      ({ permission }) => permission.permission_code,
    );

    try {
      const catalog = await adminClient.get('/permissions').expect(200);
      expect(catalog.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            permissionCode: 'M04_WRITE',
            moduleCategory: '角色與功能對應',
            assignable: true,
          }),
          expect.objectContaining({
            permissionCode: 'ORGANIZATION_COMPETITION_MANAGE',
            status: 'DISABLED',
            assignable: false,
          }),
        ]),
      );

      const initial = await adminClient
        .get('/permissions/roles/TEACHER')
        .expect(200);
      expect(initial.body.permissions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            permissionCode: 'M05_READ',
            assigned: true,
          }),
          expect.objectContaining({
            permissionCode: 'M04_WRITE',
            assigned: false,
          }),
        ]),
      );

      const beforeFailedUpdates = await prisma.role_permission.findMany({
        where: { role_id: teacherRole.id },
        select: { permission_id: true },
        orderBy: { permission_id: 'asc' },
      });
      await putRolePermissions(adminClient, adminCsrf, 'TEACHER', [
        'M05_READ',
        'M05_READ',
      ]).expect(400);
      await putRolePermissions(adminClient, adminCsrf, 'TEACHER', [
        'ORGANIZATION_COMPETITION_MANAGE',
      ]).expect(400);
      expect(
        await prisma.role_permission.findMany({
          where: { role_id: teacherRole.id },
          select: { permission_id: true },
          orderBy: { permission_id: 'asc' },
        }),
      ).toEqual(beforeFailedUpdates);

      await putRolePermissions(adminClient, adminCsrf, 'TEACHER', [
        'M05_READ',
      ]).expect(200);
      expect(
        await prisma.role_permission
          .findMany({
            where: { role_id: teacherRole.id },
            include: { permission: true },
          })
          .then((rows) =>
            rows.map(({ permission }) => permission.permission_code),
          ),
      ).toEqual(['M05_READ']);

      const oldTeacherSession = await prisma.login_session.findFirstOrThrow({
        where: { user_account_id: fixture.teacher.id, status: 'ACTIVE' },
        orderBy: { created_at: 'asc' },
      });
      expect(
        (oldTeacherSession.permission_snapshot as { permissionCodes: string[] })
          .permissionCodes,
      ).toContain('M05_WRITE');

      const newTeacherClient = request.agent(app.getHttpServer());
      await loginAs(newTeacherClient, fixture.teacher.email);
      const newTeacherSession = await prisma.login_session.findFirstOrThrow({
        where: { user_account_id: fixture.teacher.id, status: 'ACTIVE' },
        orderBy: { created_at: 'desc' },
      });
      expect(
        (newTeacherSession.permission_snapshot as { permissionCodes: string[] })
          .permissionCodes,
      ).toEqual(['M05_READ']);

      const secondAdminClient = request.agent(app.getHttpServer());
      const secondAdminCsrf = await loginAs(
        secondAdminClient,
        fixture.secondAdmin.email,
      );
      const concurrentTeacherUpdates = await Promise.all([
        putRolePermissions(adminClient, adminCsrf, 'TEACHER', ['M05_READ']),
        putRolePermissions(secondAdminClient, secondAdminCsrf, 'TEACHER', [
          'M06_READ',
        ]),
      ]);
      expect(
        concurrentTeacherUpdates.map(({ status }) => status).sort(),
      ).toEqual([200, 200]);
      const finalTeacherCodes = await prisma.role_permission
        .findMany({
          where: { role_id: teacherRole.id },
          include: { permission: true },
        })
        .then((rows) =>
          rows.map(({ permission }) => permission.permission_code).sort(),
        );
      expect([['M05_READ'], ['M06_READ']]).toContainEqual(finalTeacherCodes);

      const adminRole = await prisma.role.findUniqueOrThrow({
        where: { role_code: 'SYSTEM_ADMIN' },
        select: { id: true },
      });
      const beforeRejectedAdminUpdate = await prisma.role_permission.findMany({
        where: { role_id: adminRole.id },
        select: { permission_id: true },
        orderBy: { permission_id: 'asc' },
      });
      const rejected = await putRolePermissions(
        adminClient,
        adminCsrf,
        'SYSTEM_ADMIN',
        ['M03_WRITE'],
      ).expect(409);
      expect(rejected.body.code).toBe('LAST_SYSTEM_ADMIN_CAPABILITY_REQUIRED');
      expect(
        await prisma.role_permission.findMany({
          where: { role_id: adminRole.id },
          select: { permission_id: true },
          orderBy: { permission_id: 'asc' },
        }),
      ).toEqual(beforeRejectedAdminUpdate);

      const validAdminCodes = await prisma.role_permission
        .findMany({
          where: { role_id: adminRole.id },
          include: { permission: true },
        })
        .then((rows) =>
          rows.map(({ permission }) => permission.permission_code),
        );
      const concurrentAdminUpdates = await Promise.all([
        putRolePermissions(adminClient, adminCsrf, 'SYSTEM_ADMIN', [
          'M03_WRITE',
        ]),
        putRolePermissions(
          secondAdminClient,
          secondAdminCsrf,
          'SYSTEM_ADMIN',
          validAdminCodes,
        ),
      ]);
      expect(concurrentAdminUpdates.map(({ status }) => status).sort()).toEqual(
        [200, 409],
      );
      const finalAdminCodes = await prisma.role_permission
        .findMany({
          where: { role_id: adminRole.id },
          include: { permission: true },
        })
        .then((rows) =>
          rows.map(({ permission }) => permission.permission_code),
        );
      expect(finalAdminCodes).toEqual(
        expect.arrayContaining(['M03_WRITE', 'M04_WRITE']),
      );
    } finally {
      await putRolePermissions(
        adminClient,
        adminCsrf,
        'TEACHER',
        originalCodes,
      ).expect(200);
    }
  });

  it('rejects a caller without M03_WRITE', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const target = await createTarget();
    const teacherClient = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(teacherClient, fixture.teacher.email);
    const before = await prisma.user_role.count({
      where: { user_account_id: target.id },
    });

    const response = await patchRoles(teacherClient, csrfToken, target.id, [
      'SYSTEM_ADMIN',
    ]).expect(403);
    expect(response.body.code).toBe('M03_PERMISSION_REQUIRED');
    expect(
      await prisma.user_role.count({ where: { user_account_id: target.id } }),
    ).toBe(before);
  });

  it('rejects unauthenticated, CSRF-less, and untrusted-origin mutations', async () => {
    if (!app || !fixture || !prisma)
      throw new Error('Integration setup did not complete.');
    const target = await createTarget();
    const before = await prisma.user_role.count({
      where: { user_account_id: target.id },
    });

    const anonymous = request.agent(app.getHttpServer());
    const anonymousCsrf = await anonymous.get('/auth/csrf').expect(200);
    await anonymous
      .patch(`/teachers/${target.id}/roles`)
      .set('Origin', origin)
      .set('x-csrf-token', anonymousCsrf.body.csrfToken as string)
      .send({ roleCodes: ['SYSTEM_ADMIN'] })
      .expect(401);

    const adminClient = request.agent(app.getHttpServer());
    const csrfToken = await loginAs(adminClient, fixture.admin.email);
    await adminClient
      .patch(`/teachers/${target.id}/roles`)
      .set('Origin', origin)
      .send({ roleCodes: ['SYSTEM_ADMIN'] })
      .expect(403);
    await adminClient
      .patch(`/teachers/${target.id}/roles`)
      .set('Origin', 'https://untrusted.invalid')
      .set('x-csrf-token', csrfToken)
      .send({ roleCodes: ['SYSTEM_ADMIN'] })
      .expect(403);
    expect(
      await prisma.user_role.count({ where: { user_account_id: target.id } }),
    ).toBe(before);
  });
});

async function createFixture(
  prisma: PrismaService['client'],
): Promise<Fixture> {
  const password = randomBytes(32).toString('base64url');
  const passwordHash = await argon2.hash(password);
  return prisma.$transaction(async (tx) => {
    const roles = await tx.role.findMany({
      where: { role_code: { in: ['SYSTEM_ADMIN', 'TEACHER'] } },
      select: { id: true, role_code: true },
    });
    const roleId = (code: 'SYSTEM_ADMIN' | 'TEACHER') => {
      const role = roles.find((item) => item.role_code === code);
      if (!role) throw new Error(`Required migration role ${code} is missing.`);
      return role.id;
    };

    const create = async (
      tag: string,
      roleCodes: Array<'SYSTEM_ADMIN' | 'TEACHER'>,
    ): Promise<AccountFixture> => {
      const suffix = randomUUID().replaceAll('-', '');
      const account = await tx.user_account.create({
        data: {
          email: `m03-role-${tag}-${suffix}@example.test`,
          email_verified: true,
          password_hash: passwordHash,
          name: 'M03-09 Integration Fixture',
          account_name: `m03role${suffix.slice(0, 12)}`,
          status: 'ACTIVE',
        },
        select: { id: true, email: true },
      });
      await tx.user_role.createMany({
        data: roleCodes.map((roleCode) => ({
          user_account_id: account.id,
          role_id: roleId(roleCode),
        })),
      });
      return account;
    };

    const admin = await create('admin', ['SYSTEM_ADMIN']);
    const secondAdmin = await create('admin2', ['SYSTEM_ADMIN']);
    const teacher = await create('teacher', ['TEACHER']);
    return {
      admin,
      secondAdmin,
      teacher,
      password,
      passwordHash,
      accountIds: [admin.id, secondAdmin.id, teacher.id],
    };
  });
}

async function createAccount(
  prisma: PrismaService['client'],
  passwordHash: string,
  tag: string,
  status: 'ACTIVE' | 'DISABLED' | 'INVITED',
  roleCodes: Array<'SYSTEM_ADMIN' | 'TEACHER'>,
): Promise<AccountFixture> {
  const suffix = randomUUID().replaceAll('-', '');
  const roles = await prisma.role.findMany({
    where: { role_code: { in: roleCodes } },
    select: { id: true, role_code: true },
  });
  if (roles.length !== new Set(roleCodes).size) {
    throw new Error('A required migration role is missing.');
  }
  return prisma.$transaction(async (tx) => {
    const account = await tx.user_account.create({
      data: {
        email: `m03-role-${tag}-${suffix}@example.test`,
        email_verified: true,
        password_hash: passwordHash,
        name: 'M03-09 Integration Fixture',
        account_name: `m03role${suffix.slice(0, 12)}`,
        status,
      },
      select: { id: true, email: true },
    });
    await tx.user_role.createMany({
      data: roles.map((role) => ({
        user_account_id: account.id,
        role_id: role.id,
      })),
    });
    return account;
  });
}

async function removeFixture(
  prisma: PrismaService['client'],
  fixture: Fixture,
): Promise<void> {
  const ids = fixture.accountIds;
  await prisma.$transaction(async (tx) => {
    await tx.user_role.deleteMany({
      where: {
        OR: [{ user_account_id: { in: ids } }, { assigned_by: { in: ids } }],
      },
    });
    await tx.login_session.deleteMany({
      where: { user_account_id: { in: ids } },
    });
    await tx.user_account.deleteMany({ where: { id: { in: ids } } });
  });
}

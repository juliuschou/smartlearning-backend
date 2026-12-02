import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { AppModule } from '../src/app.module';
import { EmailOutboxProcessor } from '../src/auth/email-outbox.processor';
import { PrismaService } from '../src/database/prisma.service';
import { ConfigService } from '@nestjs/config';

export type Fixture = {
  accounts: {
    admin: { id: string; email: string };
    teacher: { id: string; email: string };
  };
  password: string;
  createdAccounts: string[];
};

export async function createApplication(expectedDatabaseUrl?: string) {
  const module = await Test.createTestingModule({
    imports: [AppModule],
  })
    // Keep outbox writes enabled without polling or sending mail.
    .overrideProvider(EmailOutboxProcessor)
    .useValue({})
    .compile();
  if (
    expectedDatabaseUrl !== undefined &&
    module.get(ConfigService).get<string>('DATABASE_URL') !==
      expectedDatabaseUrl
  ) {
    await module.close();
    throw new Error(
      'Nest database configuration does not match the verified test run.',
    );
  }
  const application = module.createNestApplication();
  application.use(cookieParser());
  // 與 src/main.ts 相同的全域 ValidationPipe（整合測試不走 main.ts bootstrap）。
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

export async function createFixture(
  prisma: PrismaService['client'],
): Promise<Fixture> {
  const suffix = randomUUID().replaceAll('-', '');
  const password = randomBytes(32).toString('base64url');
  const passwordHash = await argon2.hash(password);

  return prisma.$transaction(async (tx) => {
    // SYSTEM_ADMIN 與 TEACHER 角色由 migration 20261122000000 種入，只查詢，不建立或刪除。
    const roles = await tx.role.findMany({
      where: { role_code: { in: ['SYSTEM_ADMIN', 'TEACHER'] } },
      select: { id: true, role_code: true },
    });
    const systemAdminRole = roles.find(
      (role) => role.role_code === 'SYSTEM_ADMIN',
    )!;
    const teacherRole = roles.find((role) => role.role_code === 'TEACHER')!;

    const createAccount = async (
      tag: string,
      roleIds: string[],
    ): Promise<{ id: string; email: string }> => {
      const account = await tx.user_account.create({
        data: {
          email: `m03-${tag}-${suffix}@example.test`,
          email_verified: true,
          password_hash: passwordHash,
          name: 'M03 Integration Fixture',
          account_name: `m03-${tag}-${suffix.slice(0, 14)}`,
          status: 'ACTIVE',
        },
        select: { id: true, email: true },
      });
      for (const roleId of roleIds) {
        await tx.user_role.create({
          data: { user_account_id: account.id, role_id: roleId },
        });
      }
      return account;
    };

    const admin = await createAccount('admin', [systemAdminRole.id]);
    const teacher = await createAccount('teacher', [teacherRole.id]);
    return {
      accounts: { admin, teacher },
      password,
      createdAccounts: [],
    };
  });
}

export async function removeFixture(
  prisma: PrismaService['client'],
  fixture: Fixture,
): Promise<void> {
  const fixedAccountIds = Object.values(fixture.accounts).map(
    (account) => account.id,
  );
  await removeAccounts(prisma, [
    ...fixedAccountIds,
    ...fixture.createdAccounts,
  ]);
}

export async function removeAccounts(
  prisma: PrismaService['client'],
  ids: string[],
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.email_outbox.deleteMany({
      where: {
        related_id: {
          in: (
            await tx.one_time_link.findMany({
              where: { user_account_id: { in: ids } },
              select: { id: true },
            })
          ).map((link) => link.id),
        },
      },
    });
    await tx.one_time_link.deleteMany({
      where: { user_account_id: { in: ids } },
    });
    await tx.user_role.deleteMany({
      where: { user_account_id: { in: ids } },
    });
    await tx.login_session.deleteMany({
      where: { user_account_id: { in: ids } },
    });
    await tx.user_account.deleteMany({ where: { id: { in: ids } } });
  });
}

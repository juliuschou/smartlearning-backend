import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../database/prisma.module';
import { AccountsController } from './accounts.controller';
import { AccountsRepository } from './accounts.repository';
import { AccountsService } from './accounts.service';
import { TeacherActivityLifecycleRepository } from './teacher-activity-lifecycle.repository';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [AccountsController],
  providers: [
    AccountsRepository,
    AccountsService,
    TeacherActivityLifecycleRepository,
  ],
})
export class AccountsModule {}

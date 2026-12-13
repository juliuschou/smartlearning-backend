import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../database/prisma.module';
import { PermissionSummaryService } from './permission-summary.service';
import { PermissionManagementRepository } from './permission-management.repository';
import { PermissionManagementService } from './permission-management.service';
import { PermissionsController } from './permissions.controller';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [PermissionsController],
  providers: [
    PermissionSummaryService,
    PermissionManagementRepository,
    PermissionManagementService,
  ],
  exports: [PermissionSummaryService, PermissionManagementService],
})
export class PermissionsModule {}

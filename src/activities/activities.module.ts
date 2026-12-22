import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../database/prisma.module';
import { ActivitiesController } from './activities.controller';
import { ActivitiesRepository } from './activities.repository';
import { ActivitiesService } from './activities.service';
import { TeacherRoleGuard } from './teacher-role.guard';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [ActivitiesController],
  providers: [ActivitiesService, ActivitiesRepository, TeacherRoleGuard],
  exports: [ActivitiesService],
})
export class ActivitiesModule {}

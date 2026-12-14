import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../database/prisma.module';
import { QuestionSetsController } from './question-sets.controller';
import { QuestionSetsRepository } from './question-sets.repository';
import { QuestionSetsService } from './question-sets.service';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [QuestionSetsController],
  providers: [QuestionSetsRepository, QuestionSetsService],
})
export class QuestionSetsModule {}

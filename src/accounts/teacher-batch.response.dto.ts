import { ApiProperty } from '@nestjs/swagger';
import {
  TEACHER_BATCH_OPERATIONS,
  TeacherBatchOperation,
} from './teacher-batch.dto';

export class TeacherBatchItemResultDto {
  @ApiProperty({ format: 'uuid' })
  accountId!: string;

  @ApiProperty({ enum: ['APPLIED'] })
  status!: 'APPLIED';
}

export class TeacherBatchResponseDto {
  @ApiProperty({ format: 'uuid' })
  batchId!: string;

  @ApiProperty({ enum: TEACHER_BATCH_OPERATIONS })
  operation!: TeacherBatchOperation;

  @ApiProperty({ enum: ['COMPLETED'] })
  status!: 'COMPLETED';

  @ApiProperty({ minimum: 1, maximum: 100 })
  itemCount!: number;

  @ApiProperty({ type: [TeacherBatchItemResultDto] })
  items!: TeacherBatchItemResultDto[];
}

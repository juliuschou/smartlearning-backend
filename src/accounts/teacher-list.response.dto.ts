import { ApiProperty } from '@nestjs/swagger';

export class TeacherListItemDto {
  @ApiProperty({ format: 'uuid' })
  accountId!: string;

  @ApiProperty({ enum: ['INVITED', 'ACTIVE', 'DISABLED'] })
  status!: 'INVITED' | 'ACTIVE' | 'DISABLED';

  @ApiProperty()
  name!: string;

  @ApiProperty()
  accountName!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export class TeacherListResponseDto {
  @ApiProperty({ type: [TeacherListItemDto] })
  items!: TeacherListItemDto[];

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalItems!: number;

  @ApiProperty()
  totalPages!: number;

  @ApiProperty()
  hasNextPage!: boolean;
}

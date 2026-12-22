import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsNotEmpty,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum GroupingMode {
  INDIVIDUAL = 'INDIVIDUAL',
  TEAM = 'TEAM',
}

export enum LeaderboardMode {
  NONE = 'NONE',
  INDIVIDUAL = 'INDIVIDUAL',
  TEAM = 'TEAM',
}

export enum ActivityStatus {
  NOT_STARTED = 'NOT_STARTED',
  IN_PROGRESS = 'IN_PROGRESS',
  ENDED = 'ENDED',
}

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateActivityDto {
  @ApiProperty({ description: '教學活動名稱，必填；去除首尾空白。' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiPropertyOptional({
    description: '活動日期，格式 YYYY-MM-DD，依活動時區解讀。',
  })
  @IsOptional()
  @IsString()
  activityDate?: string;

  @ApiPropertyOptional({ description: '主辦單位，選填；去除首尾空白。' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  organizer?: string;

  @ApiPropertyOptional({ description: '活動時區；預設 Asia/Taipei。' })
  @IsOptional()
  @IsString()
  activityTimeZone?: string;

  @ApiPropertyOptional({ description: '選用的本人題庫識別碼。' })
  @IsOptional()
  @IsUUID()
  questionSetId?: string;
}

export class ActivityQueryDto {
  @ApiPropertyOptional({
    default: 1,
    minimum: 1,
    description: '超出最後一頁時回傳空 items，並保留實際 totalPages。',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({ enum: ActivityStatus })
  @IsOptional()
  @IsEnum(ActivityStatus)
  status?: ActivityStatus;
}

export class UpdateActivitySettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  activityDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  organizer?: string | null;

  @ApiPropertyOptional({ enum: GroupingMode })
  @IsOptional()
  @IsEnum(GroupingMode)
  groupingMode?: GroupingMode;

  @ApiPropertyOptional({ enum: LeaderboardMode })
  @IsOptional()
  @IsEnum(LeaderboardMode)
  leaderboardMode?: LeaderboardMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  scoringEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  anonymousMode?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  nicknameEnabled?: boolean;

  @ApiPropertyOptional({
    description:
      '選填的呼叫端期望隊伍數，必須與 teamNames 長度一致；隊伍組成以 teamNames 為準，單獨提供會被拒絕（400）。',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(10)
  teamCount?: number;

  @ApiPropertyOptional({
    description:
      '只接受完整字串隊名集合，為隊伍組成的唯一來源；TEAM 模式需 2 至 10 個不重複且非空白的隊名。',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  teamNames?: string[];
}

export class RebuildGroupingDto {
  @ApiPropertyOptional({ enum: GroupingMode })
  @IsOptional()
  @IsEnum(GroupingMode)
  groupingMode?: GroupingMode;

  @ApiPropertyOptional({ enum: LeaderboardMode })
  @IsOptional()
  @IsEnum(LeaderboardMode)
  leaderboardMode?: LeaderboardMode;

  @ApiPropertyOptional({
    description: 'TEAM 模式重建時必填 2 至 10 個不重複隊名。',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  teamNames?: string[];
}

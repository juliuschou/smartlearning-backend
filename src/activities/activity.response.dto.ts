import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ActivityStatus, GroupingMode, LeaderboardMode } from './activity.dto';

export class ActivityResponseDto {
  @ApiProperty() activityId!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ nullable: true }) activityDate!: string | null;
  @ApiProperty({ nullable: true }) organizer!: string | null;
  @ApiProperty({ enum: ActivityStatus }) status!: ActivityStatus;
  @ApiProperty({ enum: GroupingMode }) groupingMode!: GroupingMode;
  @ApiProperty({ enum: LeaderboardMode }) leaderboardMode!: LeaderboardMode;
  @ApiProperty() scoringEnabled!: boolean;
  @ApiProperty({ nullable: true }) anonymousMode!: boolean | null;
  @ApiProperty({ nullable: true }) nicknameEnabled!: boolean | null;
  @ApiProperty() modeLocked!: boolean;
  @ApiProperty() groupingLocked!: boolean;
  @ApiProperty() questionCount!: number;
  @ApiProperty() teamCount!: number;
  @ApiProperty({ type: [String] }) teamNames!: string[];
  @ApiProperty({
    description:
      '目前是否有有效的加入資訊（PIN／QR Code／連結）。為 true 時再產生加入資訊即為輪替，舊的一組整組失效。',
  })
  hasJoinInformation!: boolean;
  @ApiProperty() createdAt!: string;
}

export class ActivityListResponseDto {
  @ApiProperty({ type: [ActivityResponseDto] }) items!: ActivityResponseDto[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() totalItems!: number;
  @ApiProperty() totalPages!: number;
  @ApiProperty() hasNextPage!: boolean;
}

export class JoinInformationResponseDto {
  @ApiProperty() gamePin!: string;
  @ApiProperty({
    description: 'QR Code 可編碼的活動加入連結；QR 圖像由呼叫端依此值呈現。',
  })
  qrCodePayload!: string;
  @ApiProperty() joinUrl!: string;
  @ApiProperty() generation!: number;
}

export class ActivityDetailResponseDto extends ActivityResponseDto {
  @ApiPropertyOptional({ nullable: true })
  joinInformation?: JoinInformationResponseDto | null;
}

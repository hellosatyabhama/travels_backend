import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, Matches, Max, Min, ValidateNested } from 'class-validator';

export class AvailabilityWindowDto {
  @ApiProperty({ minimum: 0, maximum: 6, example: 1, description: '0 = Sunday ... 6 = Saturday (local business time, Asia/Kolkata).' }) @Type(() => Number) @IsInt() @Min(0) @Max(6) dayOfWeek: number;
  @ApiProperty({ example: '08:00', description: 'HH:MM, 24 hour.' }) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) startTime: string;
  @ApiProperty({ example: '20:00', description: 'HH:MM; 24:00 means the end of the day. A window cannot cross midnight: split an overnight shift over two days.' }) @Matches(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/) endTime: string;
}

export class SetAvailabilityDto {
  @ApiPropertyOptional({ enum: ['online', 'offline'], description: 'Going online needs an approved, eligible driver. Going offline is always allowed.' }) @IsOptional() @IsIn(['online', 'offline']) status?: 'online' | 'offline';
  @ApiPropertyOptional({ type: [AvailabilityWindowDto], description: 'Replaces the whole weekly schedule (an empty list clears it). At most one window per weekday.' })
  @IsOptional() @IsArray() @ArrayMaxSize(7) @ValidateNested({ each: true }) @Type(() => AvailabilityWindowDto) windows?: AvailabilityWindowDto[];
}

export class DriverAvailabilityDto {
  @ApiProperty({ enum: ['online', 'offline'] }) status: string;
  @ApiProperty({ type: [AvailabilityWindowDto] }) windows: AvailabilityWindowDto[];
  @ApiProperty({ description: 'Whether the driver may go online right now (live evaluation).' }) canGoOnline: boolean;
  @ApiProperty({ type: [String], example: ['DOCUMENTS_NONCOMPLIANT'], description: 'Why not, when canGoOnline is false.' }) blockers: string[];
  @ApiProperty({ example: [{ code: 'DRIVER_LICENCE', reason: 'expired' }], description: 'Required documents currently blocking and why (missing, expired, rejected or awaiting_review).' }) blockingDocuments: Array<{ code: string; reason: string }>;
}

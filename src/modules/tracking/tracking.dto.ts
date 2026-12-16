import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { page } from '../dispatch/dispatch-dto-support';

// ------------------------------------------------------------------ driver requests
export class StartTrackingDto {
  @ApiProperty({ description: 'Must be true: the driver has read the notice returned by GET /driver/tracking/consent-notice and agrees to share the location for this trip.' }) @IsBoolean() acknowledged: boolean;
  @ApiPropertyOptional({ description: 'The notice the driver read. When it is no longer the published one the request fails with 409 TRACKING_NOTICE_CHANGED.' }) @IsOptional() @IsUUID() legalDocumentId?: string;
  @ApiPropertyOptional({ description: 'Opaque device label kept with the session (max 200 characters).' }) @IsOptional() @IsString() @MaxLength(200) deviceId?: string;
}

export class PrivacyStopDto {
  @ApiProperty({ description: 'Why sharing is being stopped (3-500 characters; must not contain coordinates, e-mail addresses or long numbers). Never shown to the customer.' }) @IsString() @Length(3, 500) reason: string;
  @ApiPropertyOptional({ description: 'Also withdraw the consent record for the notice (a new start then needs a fresh acknowledgement anyway).' }) @IsOptional() @IsBoolean() withdrawConsent?: boolean;
}

export class IngestLocationsDto {
  @ApiProperty({ description: 'The session returned by the start call.' }) @IsUUID() trackingSessionId: string;
  @ApiProperty({
    description: 'One to TRACKING_MAX_BATCH (default 50) events. Each: clientEventId (8-64 of [A-Za-z0-9_-]), clientSequence (integer >= 0), recordedAt (ISO-8601 with zone), latitude, longitude (degrees, WGS84), optional accuracyM (m), speedMps (m/s), headingDeg [0,360), altitudeM (m), source (gps|fused|network|unknown). ' +
      'Events are judged one by one: the response says what happened to each. An event the server refuses never blocks the others.',
    type: 'array', items: { type: 'object' },
  })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) events: Record<string, unknown>[];
}

export class TrackingReasonDto {
  @ApiProperty({ description: 'Required (3-500 characters). Recorded in the audit log.' }) @IsString() @Length(3, 500) reason: string;
}

// ------------------------------------------------------------------ staff queries
export class AdminTrackingQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ['live', 'stale', 'unavailable'], description: 'Filter by freshness.' }) @IsOptional() @IsIn(['live', 'stale', 'unavailable']) state?: string;
}
export class HistoryQuery {
  @ApiProperty({ description: 'Start of the window (ISO-8601 with zone).' }) @IsISO8601({ strict: true }) from: string;
  @ApiProperty({ description: 'End of the window (ISO-8601 with zone). The window may not exceed TRACKING_HISTORY_MAX_WINDOW_MINUTES (default 1440).' }) @IsISO8601({ strict: true }) to: string;
  @ApiProperty({ description: 'Why the history is being read (3-500 characters). Recorded in the audit log without any coordinate.' }) @IsString() @Length(3, 500) purpose: string;
  @ApiPropertyOptional({ default: 100, maximum: 5000 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) limit?: number;
  @ApiPropertyOptional({ description: 'Opaque cursor from the previous page.' }) @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}
export class PartitionsDto { @ApiProperty({ minimum: 0, maximum: 12 }) @Type(() => Number) @IsInt() @Min(0) @Max(12) monthsAhead: number; }

// ------------------------------------------------------------------ responses
export class ConsentNoticeDto {
  @ApiProperty() id: string; @ApiProperty() version: string; @ApiProperty() title: string; @ApiProperty() content: string;
  @ApiProperty() effectiveFrom: string;
}
export class TrackingSessionDto {
  @ApiProperty() trackingSessionId: string; @ApiProperty() tripId: string;
  @ApiProperty({ enum: ['active', 'ended'] }) status: string;
  @ApiPropertyOptional() startedAt?: string; @ApiPropertyOptional() endedAt?: string | null; @ApiPropertyOptional() endedReason?: string | null;
}
export class DriverTrackingStatusDto {
  @ApiProperty({ enum: ['none', 'active', 'ended'] }) state: string;
  @ApiProperty({ description: 'Whether a session may be started right now.' }) canStart: boolean;
  @ApiPropertyOptional({ description: 'Why not: TRACKING_DISABLED, TRACKING_CONSENT_NOT_CONFIGURED, TRACKING_NOT_ALLOWED, TRACKING_RESUME_NEEDS_APPROVAL, TRACKING_PARTITION_COVERAGE_MISSING.' }) blockedBy?: string | null;
  @ApiPropertyOptional({ type: TrackingSessionDto }) session?: TrackingSessionDto | null;
}
export class EventOutcomeDto {
  @ApiProperty() index: number; @ApiPropertyOptional() clientEventId: string | null;
  @ApiProperty({ enum: ['accepted', 'history_only', 'duplicate', 'rejected'] }) outcome: string;
  @ApiPropertyOptional() code?: string; @ApiPropertyOptional({ type: [String], description: 'Quality hints (advisory; never a penalty).' }) flags?: string[];
}
export class IngestResultDto {
  @ApiProperty() trackingSessionId: string; @ApiProperty() serverTime: string;
  @ApiProperty({ type: [EventOutcomeDto] }) results: EventOutcomeDto[];
  @ApiProperty() accepted: number; @ApiProperty() historyOnly: number; @ApiProperty() duplicates: number; @ApiProperty() rejected: number;
}
export class TrackedPositionDto {
  @ApiProperty() latitude: number; @ApiProperty() longitude: number; @ApiPropertyOptional() accuracyM?: number | null; @ApiPropertyOptional() headingDeg?: number | null;
  @ApiProperty() recordedAt: string; @ApiProperty() ageSeconds: number;
}
export class CustomerTrackingDto {
  @ApiProperty() tripId: string;
  @ApiProperty({ enum: ['not_started', 'live', 'stale', 'unavailable', 'ended'], description: 'live: the last position is recent. stale: older than the threshold, never to be drawn as live. unavailable: sharing is off or stopped (no reason is given). ended: the trip is over.' }) state: string;
  @ApiProperty() staleAfterSeconds: number;
  @ApiPropertyOptional({ type: TrackedPositionDto, description: 'Present for live and stale only.' }) position?: TrackedPositionDto | null;
  @ApiProperty() serverTime: string;
}
export class AdminTrackingItemDto {
  @ApiProperty() tripId: string; @ApiProperty() trackingSessionId: string; @ApiProperty() driverId: string; @ApiProperty() vehicleId: string;
  @ApiProperty({ enum: ['live', 'stale', 'unavailable'] }) state: string;
  @ApiPropertyOptional() lastRecordedAt?: string | null; @ApiPropertyOptional() ageSeconds?: number | null; @ApiProperty() startedAt: string;
}
export class AdminTrackingCurrentDto extends AdminTrackingItemDto {
  @ApiPropertyOptional({ type: TrackedPositionDto }) position?: TrackedPositionDto | null; @ApiPropertyOptional() speedMps?: number | null;
}
export class HistoryPointDto {
  @ApiProperty() recordedAt: string; @ApiProperty() latitude: number; @ApiProperty() longitude: number; @ApiPropertyOptional() accuracyM?: number | null;
  @ApiPropertyOptional() speedMps?: number | null; @ApiPropertyOptional() headingDeg?: number | null; @ApiProperty() trackingSessionId: string;
}
export class HistoryPageDto { @ApiProperty({ type: [HistoryPointDto] }) points: HistoryPointDto[]; @ApiPropertyOptional() nextCursor?: string | null; @ApiProperty() truncated: boolean; }
export class CloseResultDto { @ApiProperty() ended: number; }
export class ApproveResultDto { @ApiProperty() approved: boolean; }
export class MaintenanceDto {
  @ApiProperty({ type: [String] }) partitions: string[]; @ApiProperty() defaultPartitionRows: number; @ApiProperty() coveredUntil: string | null;
  @ApiProperty() monthsAheadRequired: number; @ApiProperty() coverageOk: boolean; @ApiProperty() workerEnabled: boolean;
}
export class PartitionsCreatedDto { @ApiProperty() created: number; }
export const AdminTrackingPage = page(AdminTrackingItemDto, 'AdminTrackingPage');

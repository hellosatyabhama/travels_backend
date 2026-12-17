import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { page } from '../../dispatch/dispatch-dto-support';
import { CHANNELS } from '../core/types';
import { PURPOSES } from '../core/registry';

const CATEGORIES = [...new Set(Object.values(PURPOSES).map((p) => p.category))].sort();
const bool = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

// ------------------------------------------------------------------ inbox
export class InboxQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: CATEGORIES, description: 'Only this category.' }) @IsOptional() @IsIn(CATEGORIES) category?: string;
  @ApiPropertyOptional({ description: 'true = unread only, false = read only, omitted = both.' }) @IsOptional() @Transform(bool) @IsBoolean() unread?: boolean;
}
export class ActionDto { @ApiProperty({ description: 'App screen to open (closed list; never a URL).' }) screen: string; @ApiProperty({ nullable: true, type: String }) id: string | null; }
export class InboxItemDto {
  @ApiProperty() id: string; @ApiProperty() category: string; @ApiProperty({ nullable: true, type: String }) title: string | null; @ApiProperty() message: string;
  @ApiProperty() read: boolean; @ApiProperty() createdAt: string; @ApiProperty({ nullable: true, type: String }) readAt: string | null; @ApiProperty({ type: ActionDto, nullable: true }) action: ActionDto | null;
}
export const InboxPage = page(InboxItemDto, 'InboxPage');
export class UnreadCountDto { @ApiProperty() unread: number; }
export class MarkAllReadDto { @ApiProperty({ description: 'Notifications changed by this call.' }) marked: number; @ApiProperty() unread: number; }

// ------------------------------------------------------------------ preferences
export class PreferenceChangeDto {
  @ApiProperty({ description: "A preference category, or '*' for the whole channel." }) @IsString() @Length(1, 60) category: string;
  @ApiProperty({ enum: CHANNELS }) @IsIn(CHANNELS) channel: (typeof CHANNELS)[number];
  @ApiProperty({ description: 'true = opt in (external channels) / allow; false = opt out.' }) @IsBoolean() enabled: boolean;
}
export class UpdateNotificationPreferencesDto {
  @ApiProperty({ type: [PreferenceChangeDto], description: '1-50 changes, applied atomically.' }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PreferenceChangeDto) changes: PreferenceChangeDto[];
}
export class PreferenceItemDto {
  @ApiProperty() category: string; @ApiProperty({ enum: CHANNELS }) channel: string;
  @ApiProperty({ nullable: true, type: Boolean, description: 'null = no explicit choice: in-app is on, every external channel is off until you opt in.' }) enabled: boolean | null;
  @ApiProperty({ description: 'true = cannot be switched off (security/safety in-app).' }) locked: boolean;
}
export class NotificationPreferencesDto { @ApiProperty({ type: [PreferenceItemDto] }) items: PreferenceItemDto[]; @ApiProperty({ type: [String] }) categories: string[]; @ApiProperty({ type: [String] }) channels: string[]; }

// ------------------------------------------------------------------ devices
export class RegisterDeviceDto {
  @ApiProperty({ enum: ['android', 'ios', 'web'] }) @IsIn(['android', 'ios', 'web']) platform: 'android' | 'ios' | 'web';
  @ApiProperty({ enum: ['fcm', 'apns', 'webpush'], description: 'android: fcm. ios: apns or fcm. web: webpush or fcm.' }) @IsIn(['fcm', 'apns', 'webpush']) provider: 'fcm' | 'apns' | 'webpush';
  @ApiProperty({ description: 'Opaque push token from the provider SDK (20-4096 chars, no whitespace). Stored encrypted; never returned.' }) @IsString() @Length(20, 4096) @Matches(/^\S+$/) token: string;
  @ApiPropertyOptional({ description: 'Stable id of this installation (max 200). A new token for the same device replaces the old one.' }) @IsOptional() @IsString() @Length(1, 200) deviceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) appVersion?: string;
}
export class ReplaceTokenDto { @ApiProperty({ description: 'The new provider token.' }) @IsString() @Length(20, 4096) @Matches(/^\S+$/) token: string; }
export class PushDeviceDto {
  @ApiProperty() id: string; @ApiProperty() platform: string; @ApiProperty() provider: string; @ApiProperty({ nullable: true, type: String }) deviceId: string | null;
  @ApiProperty({ nullable: true, type: String }) appVersion: string | null; @ApiProperty() lastSeenAt: string; @ApiProperty() createdAt: string; @ApiProperty({ description: 'Registered from the session making this request.' }) current: boolean;
}

// ------------------------------------------------------------------ admin
export class AdminNotificationQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ['pending', 'queued', 'processing', 'sent', 'delivered', 'retry_scheduled', 'failed', 'delivery_unknown', 'suppressed', 'cancelled'] }) @IsOptional() @IsIn(['pending', 'queued', 'processing', 'sent', 'delivered', 'retry_scheduled', 'failed', 'delivery_unknown', 'suppressed', 'cancelled']) status?: string;
  @ApiPropertyOptional({ enum: CHANNELS }) @IsOptional() @IsIn(CHANNELS) channel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) eventType?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional({ description: 'true = only failed and delivery_unknown (the dead-letter view).' }) @IsOptional() @Transform(bool) @IsBoolean() attention?: boolean;
}
export class AdminNotificationDto {
  @ApiProperty() id: string; @ApiProperty() userId: string; @ApiProperty() eventType: string; @ApiProperty() channel: string; @ApiProperty() status: string;
  @ApiProperty({ nullable: true, type: String }) classification: string | null; @ApiProperty({ nullable: true, type: String }) category: string | null;
  @ApiProperty() attemptCount: number; @ApiProperty() manualRetryCount: number; @ApiProperty({ nullable: true, type: String }) nextAttemptAt: string | null;
  @ApiProperty({ nullable: true, type: String }) lastErrorCode: string | null; @ApiProperty({ nullable: true, type: String }) suppressedReason: string | null;
  @ApiProperty() createdAt: string; @ApiProperty({ nullable: true, type: String }) sentAt: string | null; @ApiProperty() updatedAt: string;
}
export const AdminNotificationPage = page(AdminNotificationDto, 'AdminNotificationPage');
export class AttemptDto { @ApiProperty() attempt: number; @ApiProperty() provider: string; @ApiProperty({ nullable: true, type: String }) providerReference: string | null; @ApiProperty() status: string; @ApiProperty({ nullable: true, type: String }) errorCode: string | null; @ApiProperty() attemptedAt: string; @ApiProperty({ nullable: true, type: String }) completedAt: string | null; }
export class NotificationEventDto { @ApiProperty() type: string; @ApiProperty() at: string; @ApiProperty({ type: 'object', additionalProperties: true }) metadata: Record<string, unknown>; }
export class AdminNotificationDetailDto extends AdminNotificationDto {
  @ApiProperty({ nullable: true, type: String }) outboxEventId: string | null; @ApiProperty({ nullable: true, type: String }) bookingId: string | null; @ApiProperty({ nullable: true, type: String }) tripId: string | null;
  @ApiProperty({ nullable: true, type: String }) locale: string | null; @ApiProperty({ nullable: true, type: String }) readAt: string | null;
  @ApiProperty({ type: [AttemptDto] }) attempts: AttemptDto[]; @ApiProperty({ type: [NotificationEventDto] }) events: NotificationEventDto[];
}
export class RetryDto {
  @ApiProperty({ description: 'Why this is being retried (3-500 characters). Audited.' }) @IsString() @Length(3, 500) reason: string;
  @ApiPropertyOptional({ description: 'Required for delivery_unknown: confirms the original message may already have reached the recipient.' }) @IsOptional() @IsBoolean() acknowledgeDuplicateRisk?: boolean;
}
export class ProviderStatusDto { @ApiProperty() provider: string; @ApiProperty() channel: string; @ApiProperty() configured: boolean; @ApiProperty() enabled: boolean; @ApiProperty() workerEnabled: boolean; }
export class SummaryDto {
  @ApiProperty({ type: 'object', additionalProperties: true }) orchestrator: Record<string, unknown>; @ApiProperty() recoveryWorkerEnabled: boolean;
  @ApiProperty({ type: 'array', items: { type: 'object', additionalProperties: true } }) notificationsByChannelAndStatus: Record<string, unknown>[];
  @ApiProperty({ nullable: true, type: String }) oldestWaitingAt: string | null; @ApiProperty({ type: 'object', additionalProperties: true }) eventLedger: Record<string, number>;
  @ApiProperty({ type: 'object', additionalProperties: true, description: 'Redis job counts per channel queue; null = Redis unreachable.' }) queues: Record<string, unknown>;
}

// ------------------------------------------------------------------ templates
export class TemplateQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: CHANNELS }) @IsOptional() @IsIn(CHANNELS) channel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) eventType?: string;
}
export class TemplateSummaryDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() eventType: string; @ApiProperty() channel: string; @ApiProperty() name: string; @ApiProperty() status: string;
  @ApiProperty() publishedVersions: number; @ApiProperty() draftVersions: number; @ApiProperty({ description: 'false = no registered business event produces this purpose yet.' }) authorable: boolean;
}
export const TemplatePage = page(TemplateSummaryDto, 'TemplatePage');
export class TemplateVersionDto {
  @ApiProperty() id: string; @ApiProperty({ required: false }) templateId?: string; @ApiProperty() versionNumber: number; @ApiProperty() language: string; @ApiProperty({ nullable: true, type: String }) subject: string | null; @ApiProperty() body: string;
  @ApiProperty({ enum: ['draft', 'published', 'retired'] }) status: string; @ApiProperty({ nullable: true, type: String }) providerTemplateRef: string | null; @ApiProperty({ nullable: true, type: String }) publishedAt: string | null; @ApiProperty() createdAt: string;
}
export class TemplateVariableDto { @ApiProperty() name: string; @ApiProperty() required: boolean; @ApiProperty() allowedOnChannel: boolean; @ApiProperty() description: string; }
export class TemplateDetailDto extends TemplateSummaryDto {
  @ApiProperty({ type: [TemplateVariableDto], description: 'The variable contract for this template.' }) variables: TemplateVariableDto[];
  @ApiProperty({ type: [TemplateVersionDto] }) versions: TemplateVersionDto[];
}
export class TemplateContentDto {
  @ApiProperty({ description: "Language such as 'en' or 'en-IN'." }) @IsString() @Matches(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/) language: string;
  @ApiPropertyOptional({ nullable: true, description: 'Title/subject (in-app, push, e-mail). Plain text with {{variable}} placeholders only.' }) @IsOptional() @IsString() @MaxLength(400) subject?: string | null;
  @ApiProperty({ description: 'Plain text with {{variable}} placeholders only: no expressions, helpers, URLs or HTML.' }) @IsString() @Length(1, 15000) body: string;
  @ApiPropertyOptional({ nullable: true, description: 'Provider-approved template id (SMS/DLT, WhatsApp) where the channel requires one.' }) @IsOptional() @IsString() @MaxLength(150) providerTemplateRef?: string | null;
}
export class UpdateTemplateVersionDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(400) subject?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 15000) body?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(150) providerTemplateRef?: string | null;
}
export class TemplateErrorDto { @ApiProperty() code: string; @ApiProperty() message: string; @ApiProperty({ nullable: true, type: String }) variable: string | null; }
export class RenderedDto { @ApiProperty({ nullable: true, type: String }) title: string | null; @ApiProperty() body: string; @ApiProperty({ nullable: true, type: String }) html: string | null; }
export class TemplatePreviewDto {
  @ApiProperty() valid: boolean; @ApiProperty({ type: [TemplateErrorDto] }) errors: TemplateErrorDto[]; @ApiProperty({ type: RenderedDto, nullable: true }) rendered: RenderedDto | null;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' }, description: 'The synthetic values used. No real data is ever read.' }) sampleVariables: Record<string, string>;
}
export class NotificationReasonDto { @ApiProperty({ description: 'Why (3-500 characters). Audited.' }) @IsString() @Length(3, 500) reason: string; }

// @db-gen:manual
import { applyDecorators, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiExtension, ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse, ApiUnprocessableEntityResponse } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { paged } from '../dispatch/dispatch-dto-support';
import { NotificationAdminService } from './notification-admin.service';
import { DevicesService } from './devices.service';
import { InboxService } from './inbox.service';
import { PreferencesService } from './preferences.service';
import { TemplatesService } from './templates.service';
import {
  AdminNotificationDetailDto, AdminNotificationPage, AdminNotificationQuery, PushDeviceDto, InboxItemDto, InboxPage, InboxQuery, MarkAllReadDto, NotificationPreferencesDto, ProviderStatusDto, NotificationReasonDto,
  RegisterDeviceDto, ReplaceTokenDto, RetryDto, SummaryDto, TemplateContentDto, TemplateDetailDto, TemplatePage, TemplatePreviewDto, TemplateQuery, TemplateVersionDto, UnreadCountDto,
  UpdateNotificationPreferencesDto, UpdateTemplateVersionDto,
} from './dto/notification.dto';

/** What the generated OpenAPI document says about an operation: the permission it needs and whether it needs a recent sign-in (step-up / MFA freshness). */
const Doc = (permission: string | null, stepUp = false) => applyDecorators(
  ApiExtension('x-required-permission', permission ?? 'authenticated (own data only)'), ApiExtension('x-step-up', stepUp),
  ApiUnauthorizedResponse({ description: 'Missing, invalid or expired bearer token.' }),
  ...(permission ? [ApiForbiddenResponse({ description: `Requires the permission ${permission}${stepUp ? ' and a recent authentication (step-up)' : ''}.` })] : []),
);
const rid = (req: { id?: string }) => (typeof req.id === 'string' ? req.id.slice(0, 100) : null);

/**
 * The signed-in user's own notifications, preferences and push devices (customers, drivers, fleet partners and staff alike). The account is ALWAYS the
 * authenticated principal: no user id is accepted from the client, and another account's notification or device answers 404 exactly like a missing one.
 */
@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly inbox: InboxService, private readonly prefs: PreferencesService, private readonly devices: DevicesService) {}

  @Get() @RateLimit(120, 60) @Doc(null)
  @ApiOperation({ summary: 'My in-app notifications', description: 'Newest first (created time, then id). limit max 100. Filters: category, unread (true = unread only, false = read only).' }) @ApiOkResponse({ type: InboxPage })
  async list(@CurrentUser() p: AuthPrincipal, @Query() q: InboxQuery) { return paged(await this.inbox.list(p.userId, q), q); }

  @Get('unread-count') @RateLimit(240, 60) @Doc(null)
  @ApiOperation({ summary: 'How many of my in-app notifications are unread' }) @ApiOkResponse({ type: UnreadCountDto })
  async unread(@CurrentUser() p: AuthPrincipal) { return { unread: await this.inbox.unreadCount(p.userId) }; }

  @Post('read-all') @HttpCode(200) @RateLimit(30, 60) @Doc(null)
  @ApiOperation({ summary: 'Mark all my notifications as read', description: 'Marks what is unread and committed when the call runs; one that arrives meanwhile stays unread. Repeating it changes nothing (marked = 0).' }) @ApiOkResponse({ type: MarkAllReadDto })
  async readAll(@CurrentUser() p: AuthPrincipal) { const r = await this.inbox.markAllRead(p.userId); return { ...r, unread: await this.inbox.unreadCount(p.userId) }; }

  @Get('preferences') @RateLimit(60, 60) @Doc(null)
  @ApiOperation({ summary: 'My notification preferences', description: "enabled null = no explicit choice: in-app is on and every external channel is OFF until opted in. category '*' is the whole-channel switch." }) @ApiOkResponse({ type: NotificationPreferencesDto })
  prefsGet(@CurrentUser() p: AuthPrincipal) { return this.prefs.get(p.userId); }

  @Put('preferences') @RateLimit(30, 60) @Doc(null)
  @ApiOperation({ summary: 'Change my notification preferences', description: 'Atomic and idempotent (PUT of explicit values). Security/safety in-app notices cannot be switched off (422 PREFERENCE_LOCKED). Opt-outs apply to messages that are already queued.' }) @ApiOkResponse({ type: NotificationPreferencesDto }) @ApiUnprocessableEntityResponse({ description: 'PREFERENCE_CATEGORY_UNKNOWN | PREFERENCE_LOCKED | PREFERENCE_NOT_SUPPORTED' })
  prefsPut(@CurrentUser() p: AuthPrincipal, @Body() dto: UpdateNotificationPreferencesDto) { return this.prefs.update(p.userId, dto.changes); }

  @Get('devices') @RateLimit(60, 60) @Doc(null)
  @ApiOperation({ summary: 'My registered push devices', description: 'Never contains a push token.' }) @ApiOkResponse({ type: [PushDeviceDto] })
  devicesList(@CurrentUser() p: AuthPrincipal) { return this.devices.list(p); }

  @Post('devices') @HttpCode(200) @RateLimit(20, 60) @Doc(null)
  @ApiOperation({ summary: 'Register (or refresh) this device for push', description: 'Idempotent for the same token. A token already active for ANOTHER account is moved to this account (the previous account stops receiving pushes on it). A new token for the same deviceId replaces the old one. Needs a signed-in session; the token is encrypted and never returned.' })
  @ApiOkResponse({ type: PushDeviceDto }) @ApiUnprocessableEntityResponse({ description: 'DEVICE_PROVIDER_MISMATCH | DEVICE_SESSION_REQUIRED | INVALID_IDENTIFIER' })
  devicesRegister(@CurrentUser() p: AuthPrincipal, @Body() dto: RegisterDeviceDto) { return this.devices.register(p, dto); }

  @Put('devices/:id/token') @RateLimit(20, 60) @Doc(null)
  @ApiOperation({ summary: 'Replace the push token of one of my devices', description: "404 DEVICE_NOT_FOUND for a device that is not mine or is already removed." }) @ApiOkResponse({ type: PushDeviceDto }) @ApiNotFoundResponse({ description: 'DEVICE_NOT_FOUND' })
  devicesReplace(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplaceTokenDto) { return this.devices.replace(p, id, dto.token); }

  @Delete('devices/:id') @HttpCode(204) @RateLimit(30, 60) @Doc(null)
  @ApiOperation({ summary: 'Stop push to one of my devices (logout / unregister)', description: 'The token is deactivated at once.' }) @ApiNoContentResponse() @ApiNotFoundResponse({ description: 'DEVICE_NOT_FOUND' })
  async devicesRemove(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { await this.devices.remove(p.userId, id); }

  @Get(':id') @RateLimit(120, 60) @Doc(null)
  @ApiOperation({ summary: 'One of my notifications' }) @ApiOkResponse({ type: InboxItemDto }) @ApiNotFoundResponse({ description: 'NOTIFICATION_NOT_FOUND (also for another account\'s id)' })
  one(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.inbox.get(p.userId, id); }

  @Post(':id/read') @HttpCode(200) @RateLimit(120, 60) @Doc(null)
  @ApiOperation({ summary: 'Mark one notification as read', description: 'Idempotent: an already-read notification is returned unchanged.' }) @ApiOkResponse({ type: InboxItemDto }) @ApiNotFoundResponse({ description: 'NOTIFICATION_NOT_FOUND' })
  read(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.inbox.markRead(p.userId, id); }
}

/** Staff operations. Metadata only: no message text, address or token is ever returned. */
@ApiTags('Admin: notifications')
@ApiBearerAuth()
@Controller('admin/notifications')
export class AdminNotificationsController {
  constructor(private readonly admin: NotificationAdminService, private readonly templates: TemplatesService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('notifications:read') @Doc('notifications:read')
  @ApiOperation({ summary: 'Notification deliveries (metadata only)', description: 'Filter by status, channel, eventType, userId. attention=true lists failed and delivery_unknown (the dead-letter view). Newest first.' }) @ApiOkResponse({ type: AdminNotificationPage })
  async list(@Query() q: AdminNotificationQuery) { return paged(await this.admin.list(q), q); }

  @Get('summary') @RateLimit(30, 60) @RequirePermissions('notifications:read') @Doc('notifications:read')
  @ApiOperation({ summary: 'Delivery and queue health', description: 'Counts by channel and state, oldest waiting item, event backlog, Redis queue counts (null when Redis is unreachable).' }) @ApiOkResponse({ type: SummaryDto })
  summary() { return this.admin.summary(); }

  @Get('providers') @RateLimit(30, 60) @RequirePermissions('notifications:providers_read') @Doc('notifications:providers_read')
  @ApiOperation({ summary: 'Provider status per channel', description: 'Names and booleans only: never credentials, hosts or sender identities. Every external provider is unconfigured/disabled by default.' }) @ApiOkResponse({ type: [ProviderStatusDto] })
  providers() { return this.admin.providerStatus(); }

  @Get('templates') @RateLimit(60, 60) @RequirePermissions('notifications:read') @Doc('notifications:read')
  @ApiOperation({ summary: 'Template definitions' }) @ApiOkResponse({ type: TemplatePage })
  async templateList(@Query() q: TemplateQuery) { return paged(await this.templates.list(q), q); }

  @Get('templates/:id') @RateLimit(60, 60) @RequirePermissions('notifications:read') @Doc('notifications:read')
  @ApiOperation({ summary: 'One template with its variable contract and versions' }) @ApiOkResponse({ type: TemplateDetailDto }) @ApiNotFoundResponse({ description: 'TEMPLATE_NOT_FOUND' })
  templateDetail(@Param('id', ParseUUIDPipe) id: string) { return this.templates.detail(id); }

  @Post('templates/:id/preview') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('notifications:manage_templates') @Doc('notifications:manage_templates')
  @ApiOperation({ summary: 'Validate and preview template text with synthetic values', description: 'Reads no customer data, writes nothing, sends nothing and queues nothing. Problems are returned in `errors` (HTTP 200, valid=false).' }) @ApiOkResponse({ type: TemplatePreviewDto })
  preview(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateContentDto) { return this.templates.preview(id, dto); }

  @Post('templates/:id/versions') @HttpCode(201) @RateLimit(30, 60) @RequirePermissions('notifications:manage_templates') @Doc('notifications:manage_templates')
  @ApiOperation({ summary: 'Create a draft template version', description: 'Validated against the variable contract. A draft is never used for delivery. 422 TEMPLATE_INVALID / TEMPLATE_PURPOSE_NOT_ACTIVE / TEMPLATE_CHANNEL_NOT_SUPPORTED.' }) @ApiOkResponse({ type: TemplateVersionDto })
  createVersion(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateContentDto, @Req() req: { id?: string }) { return this.templates.createDraft(p.userId, id, dto, rid(req)); }

  @Patch('template-versions/:versionId') @RateLimit(30, 60) @RequirePermissions('notifications:manage_templates') @Doc('notifications:manage_templates')
  @ApiOperation({ summary: 'Edit a draft template version', description: '409 TEMPLATE_VERSION_NOT_DRAFT for a published or retired version.' }) @ApiOkResponse({ type: TemplateVersionDto })
  updateVersion(@CurrentUser() p: AuthPrincipal, @Param('versionId', ParseUUIDPipe) id: string, @Body() dto: UpdateTemplateVersionDto, @Req() req: { id?: string }) { return this.templates.updateDraft(p.userId, id, dto, rid(req)); }

  @Post('template-versions/:versionId/publish') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('notifications:publish_templates') @RequireRecentAuth() @Doc('notifications:publish_templates', true)
  @ApiOperation({ summary: 'Publish a draft template version', description: 'Re-validates, retires the version currently live for the same template and language, and publishes this one atomically. Messages already created keep their own text. Needs a recent authentication; audited with the reason.' }) @ApiOkResponse({ type: TemplateVersionDto })
  publish(@CurrentUser() p: AuthPrincipal, @Param('versionId', ParseUUIDPipe) id: string, @Body() dto: NotificationReasonDto, @Req() req: { id?: string }) { return this.templates.publish(p.userId, id, dto.reason, rid(req)); }

  @Post('template-versions/:versionId/retire') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('notifications:publish_templates') @RequireRecentAuth() @Doc('notifications:publish_templates', true)
  @ApiOperation({ summary: 'Retire the published template version', description: 'After this the template has no live wording for that language and notifications that need it are not created (fail closed).' }) @ApiOkResponse({ type: TemplateVersionDto })
  retire(@CurrentUser() p: AuthPrincipal, @Param('versionId', ParseUUIDPipe) id: string, @Body() dto: NotificationReasonDto, @Req() req: { id?: string }) { return this.templates.retire(p.userId, id, dto.reason, rid(req)); }

  @Get(':id') @RateLimit(60, 60) @RequirePermissions('notifications:read') @Doc('notifications:read')
  @ApiOperation({ summary: 'One notification delivery with its attempts (metadata only)' }) @ApiOkResponse({ type: AdminNotificationDetailDto }) @ApiNotFoundResponse({ description: 'NOTIFICATION_NOT_FOUND' })
  detail(@Param('id', ParseUUIDPipe) id: string) { return this.admin.detail(id); }

  @Post(':id/retry') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('notifications:retry') @RequireRecentAuth() @Doc('notifications:retry', true)
  @ApiOperation({ summary: 'Retry a failed or delivery_unknown external notification', description: 'Bounded (NOTIFICATION_ADMIN_RETRY_MAX), audited, needs a reason and a recent authentication. delivery_unknown also needs acknowledgeDuplicateRisk. Preferences, consent, contact and provider are re-checked when it is sent, so a retry cannot override an opt-out. 409 NOTIFICATION_NOT_RETRYABLE / RETRY_LIMIT_REACHED.' }) @ApiOkResponse({ type: AdminNotificationDetailDto })
  retry(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RetryDto, @Req() req: { id?: string }) { return this.admin.retry(p.userId, id, dto.reason, dto.acknowledgeDuplicateRisk === true, rid(req)); }
}

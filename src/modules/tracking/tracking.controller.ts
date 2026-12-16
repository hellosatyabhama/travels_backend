// @db-gen:manual
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiExtension, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { applyDecorators } from '@nestjs/common';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { paged } from '../dispatch/dispatch-dto-support';
import { LocationIngestService } from './location-ingest.service';
import { PartitionMaintenanceService } from './partition-maintenance.service';
import { TrackingConfig } from './tracking.config';
import {
  AdminTrackingCurrentDto, AdminTrackingPage, AdminTrackingQuery, ApproveResultDto, CloseResultDto, ConsentNoticeDto, CustomerTrackingDto, DriverTrackingStatusDto, HistoryPageDto, HistoryQuery,
  IngestLocationsDto, IngestResultDto, MaintenanceDto, PartitionsCreatedDto, PartitionsDto, PrivacyStopDto, StartTrackingDto, TrackingReasonDto, TrackingSessionDto,
} from './tracking.dto';
import { TrackingQueryService } from './tracking-query.service';
import { TrackingSessionService } from './tracking-session.service';

/** What the generated OpenAPI document must say about an operation: the permission it needs, whether it needs a recent sign-in, and (for the driver operations) the disabled-mode answer. */
const Doc = (permission: string, stepUp = false) => applyDecorators(
  ApiExtension('x-required-permission', permission), ApiExtension('x-step-up', stepUp),
  ApiUnauthorizedResponse({ description: 'Missing, invalid or expired bearer token.' }),
  ApiForbiddenResponse({ description: `Requires the permission ${permission}${stepUp ? ' and a recent authentication (step-up)' : ''}.` }),
  ...(permission === 'tracking:share' ? [ApiConflictResponse({ description: 'TRACKING_DISABLED while TRACKING_ENABLED=false (the shipped default); other TRACKING_* codes explain why sharing cannot start.' })] : []),
);


/** Driver side. The driver is always the authenticated account: no driver, vehicle or assignment id is ever read from the body. */
@ApiTags('Driver: tracking')
@ApiBearerAuth()
@Controller('driver')
export class DriverTrackingController {
  constructor(private readonly sessions: TrackingSessionService, private readonly ingest: LocationIngestService) {}

  @Get('tracking/consent-notice') @RateLimit(30, 60) @RequirePermissions('tracking:share') @Doc('tracking:share')
  @ApiOperation({ summary: 'The published location notice the driver must read', description: '409 TRACKING_DISABLED when sharing is switched off, 409 TRACKING_CONSENT_NOT_CONFIGURED when no approved notice is published.' }) @ApiOkResponse({ type: ConsentNoticeDto })
  notice(@CurrentUser() p: AuthPrincipal) { return this.sessions.consentNotice(p.userId); }

  @Get('trips/:id/tracking') @RateLimit(60, 60) @RequirePermissions('tracking:share') @Doc('tracking:share')
  @ApiOperation({ summary: 'Can I share on this trip, and is a session active?', description: 'state none|active|ended; blockedBy names why a start would fail.' }) @ApiOkResponse({ type: DriverTrackingStatusDto })
  status(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.sessions.status(p.userId, id); }

  @Post('trips/:id/tracking/start') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('tracking:share') @Doc('tracking:share')
  @ApiOperation({ summary: 'Start sharing on this trip', description: 'Needs acknowledged=true and a published notice; only while the trip is en route, arrived or in progress. Starting again returns the same active session. 409 TRACKING_NOT_ALLOWED / TRACKING_CONSENT_NOT_CONFIGURED / TRACKING_NOTICE_CHANGED / TRACKING_RESUME_NEEDS_APPROVAL.' }) @ApiOkResponse({ type: TrackingSessionDto })
  start(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartTrackingDto, @Req() req: { ip?: string }) { return this.sessions.start(p, id, dto, { ip: req.ip ?? null }); }

  @Post('trips/:id/tracking/privacy-stop') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('tracking:share') @Doc('tracking:share')
  @ApiOperation({ summary: 'Stop sharing now, for privacy or safety', description: 'Immediate and final for that session; never needs staff approval. Starting again needs a new acknowledgement and operations approval. Repeating changes nothing. Neither the trip nor the driver is penalised.' }) @ApiOkResponse({ type: TrackingSessionDto })
  stop(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PrivacyStopDto) { return this.sessions.privacyStop(p, id, dto.reason, dto.withdrawConsent === true); }

  @Post('trips/:id/locations') @HttpCode(200) @RequirePermissions('tracking:share') @Doc('tracking:share')
  @ApiOperation({ summary: 'Send one or more location events', description: 'HTTP 200 with one outcome per event: accepted (became the latest), history_only (stored, older than the latest), duplicate (already stored identically), rejected (permanent, with a code). Remove accepted, history_only and duplicate events from the offline queue; rejected events are final. 409 TRACKING_SESSION_ENDED means discard the whole queue. 5xx/429 and network errors: resend the same events unchanged.' }) @ApiOkResponse({ type: IngestResultDto })
  locations(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IngestLocationsDto) { return this.ingest.ingest(p, id, dto); }
}

@ApiTags('Customer: tracking')
@ApiBearerAuth()
@Controller('trips/booking/:bookingId/tracking')
export class CustomerTrackingController {
  constructor(private readonly q: TrackingQueryService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('tracking:read') @Doc('tracking:read')
  @ApiOperation({ summary: 'Where is my vehicle?', description: 'The latest position with its age. state: not_started | live | stale | unavailable | ended. A stale position is never live. No history, no driver identity.' }) @ApiOkResponse({ type: CustomerTrackingDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('bookingId', ParseUUIDPipe) id: string) { return this.q.customer(p.userId, id); }
}

@ApiTags('Admin: tracking')
@ApiBearerAuth()
@Controller('admin/tracking')
export class AdminTrackingController {
  constructor(private readonly q: TrackingQueryService, private readonly sessions: TrackingSessionService, private readonly parts: PartitionMaintenanceService, private readonly cfg: TrackingConfig) {}

  @Get('trips') @RateLimit(60, 60) @RequirePermissions('tracking:read') @Doc('tracking:read')
  @ApiOperation({ summary: 'Active tracking sessions (no positions)', description: 'Operating roles see all; SUPPORT sees only trips linked to its own open ticket or acknowledged incident.' }) @ApiOkResponse({ type: AdminTrackingPage })
  async list(@CurrentUser() p: AuthPrincipal, @Query() q: AdminTrackingQuery) { return paged(await this.q.staffList(p, { page: q.page, limit: q.limit, skip: q.skip, state: q.state }), q); }

  @Get('trips/:tripId') @RateLimit(60, 60) @RequirePermissions('tracking:read') @Doc('tracking:read')
  @ApiOperation({ summary: 'Current position of one trip' }) @ApiOkResponse({ type: AdminTrackingCurrentDto })
  current(@CurrentUser() p: AuthPrincipal, @Param('tripId', ParseUUIDPipe) id: string) { return this.q.staffCurrent(p, id); }

  @Get('trips/:tripId/history') @RateLimit(20, 60) @RequirePermissions('tracking:history') @Doc('tracking:history')
  @ApiOperation({ summary: 'Bounded location history of one trip', description: 'Needs a purpose, a window within TRACKING_HISTORY_MAX_WINDOW_MINUTES and returns at most TRACKING_HISTORY_MAX_POINTS points per page. Every read is audited (window, count, purpose; never coordinates).' }) @ApiOkResponse({ type: HistoryPageDto })
  history(@CurrentUser() p: AuthPrincipal, @Param('tripId', ParseUUIDPipe) id: string, @Query() q: HistoryQuery) { return this.q.history(p, id, q); }

  @Post('trips/:tripId/close') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('tracking:manage') @RequireRecentAuth() @Doc('tracking:manage', true)
  @ApiOperation({ summary: 'End tracking on a trip', description: 'Ends every open session of the trip (reason operator_closed). Needs a reason and recent sign-in. The trip itself is not changed.' }) @ApiOkResponse({ type: CloseResultDto })
  close(@CurrentUser() p: AuthPrincipal, @Param('tripId', ParseUUIDPipe) id: string, @Body() dto: TrackingReasonDto) { return this.sessions.operatorClose(p, id, dto.reason); }

  @Post('trips/:tripId/approve-resume') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('tracking:manage') @RequireRecentAuth() @Doc('tracking:manage', true)
  @ApiOperation({ summary: 'Allow the driver to start sharing again after a privacy stop', description: 'Does not start tracking: the driver still has to acknowledge the notice and start a new session.' }) @ApiOkResponse({ type: ApproveResultDto })
  approve(@CurrentUser() p: AuthPrincipal, @Param('tripId', ParseUUIDPipe) id: string, @Body() dto: TrackingReasonDto) { return this.sessions.approveResume(p, id, dto.reason); }

  @Get('maintenance') @RateLimit(20, 60) @RequirePermissions('tracking:manage') @Doc('tracking:manage')
  @ApiOperation({ summary: 'Location partition coverage', description: 'Existing month partitions, rows in the default partition and whether sharing may start. No location data.' }) @ApiOkResponse({ type: MaintenanceDto })
  maintenance() { return this.parts.status(); }

  @Post('maintenance/partitions') @HttpCode(200) @RateLimit(5, 60) @RequirePermissions('tracking:manage') @RequireRecentAuth() @Doc('tracking:manage', true)
  @ApiOperation({ summary: 'Create the next month partitions', description: 'Additive and idempotent. Never moves, detaches or deletes data. 409 TRACKING_PARTITION_BLOCKED when the default partition holds rows for a month to be created.' }) @ApiOkResponse({ type: PartitionsCreatedDto })
  async partitions(@CurrentUser() p: AuthPrincipal, @Body() dto: PartitionsDto) { return { created: await this.parts.ensure(dto.monthsAhead, p.userId) }; }
}

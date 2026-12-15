import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { AssignmentsService } from '../assignments/assignments.service';
import { paged } from './dispatch-dto-support';
import { DispatchMatchingService } from './dispatch-matching.service';
import { DispatchQueueService } from './dispatch-queue.service';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { AdminAssignmentDto, CandidatesDto, DispatchBookingViewDto, EscalationResultDto, CandidatesQuery, CreateAssignmentDto, DispatchQueueQuery, EscalateDto, QueuePage, ReassignDto, WithdrawDto } from './dispatch.dto';
import { notFoundErr, openRequestFor, safeText } from './dispatch-support';

const KEY = { name: 'Idempotency-Key', required: true, description: '8-128 characters (letters, digits, . _ : -). Reuse it when retrying.' };

/**
 * Administrative dispatch (Phase 15.1-15.3). Dispatch is MANUAL: nothing here assigns a driver automatically. Reads need dispatch:read; creating an
 * assignment needs dispatch:assign; replacing or withdrawing one needs dispatch:reassign AND a recent re-authentication, with a reason.
 */
@ApiTags('Admin: dispatch')
@ApiBearerAuth()
@Controller('admin')
export class DispatchController {
  constructor(
    private readonly queue: DispatchQueueService, private readonly matching: DispatchMatchingService, private readonly assignments: AssignmentsService,
    private readonly ds: DataSource, private readonly audit: FleetAuditService,
  ) {}

  @Get('dispatch/queue') @RateLimit(60, 60) @RequirePermissions('dispatch:read')
  @ApiOperation({ summary: 'Dispatch queue', description: 'Confirmed bookings by operational view, each with its dispatch readiness (structured blocker codes), live assignment, last assignment outcome and trip status.' }) @ApiOkResponse({ type: QueuePage })
  async list(@Query() q: DispatchQueueQuery) {
    return paged(await this.queue.list({ view: q.view ?? 'awaiting', serviceAreaId: q.serviceAreaId, vehicleCategoryId: q.vehicleCategoryId, from: q.from, to: q.to, q: q.q, sort: q.sort ?? 'pickup_asc', limit: q.limit, offset: q.skip }), q);
  }

  @Get('dispatch/bookings/:bookingId') @RateLimit(60, 60) @RequirePermissions('dispatch:read')
  @ApiOperation({ summary: 'One booking as dispatch sees it', description: 'Stops, readiness, dispatch requests with their attempts, every assignment and the trip. No customer contact details.' }) @ApiOkResponse({ type: DispatchBookingViewDto })
  detail(@Param('bookingId', ParseUUIDPipe) id: string) { return this.queue.detail(id); }

  @Get('dispatch/bookings/:bookingId/candidates') @RateLimit(30, 60) @RequirePermissions('dispatch:read')
  @ApiOperation({ summary: 'Eligible driver and vehicle pairs for a booking', description: 'Deterministic and explained. A list is advice: the database repeats every hard rule when the assignment is created. There is no nearest-driver logic (live location is a later phase).' }) @ApiOkResponse({ type: CandidatesDto })
  candidates(@Param('bookingId', ParseUUIDPipe) id: string, @Query() q: CandidatesQuery) {
    return this.matching.candidates(id, { pairing: q.pairing ?? 'standing', includeRejected: q.includeRejected ?? false, limit: Math.min(100, Math.max(1, Number(q.limit) || 25)) });
  }

  @Post('dispatch/bookings/:bookingId/assignments') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('dispatch:assign') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Offer a booking to a driver and vehicle', description: 'Revalidates the booking and the pair inside the transaction. 409 DRIVER_ALREADY_COMMITTED / VEHICLE_ALREADY_COMMITTED / ASSIGNMENT_ALREADY_EXISTS; 422 BOOKING_NOT_DISPATCHABLE / ASSIGNMENT_BLOCKED with codes.' }) @ApiOkResponse({ type: AdminAssignmentDto })
  create(@CurrentUser() p: AuthPrincipal, @Param('bookingId', ParseUUIDPipe) id: string, @Body() dto: CreateAssignmentDto, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) { return this.assignments.create(p, id, dto, key, ctx); }

  @Get('dispatch/bookings/:bookingId/assignments') @RateLimit(60, 60) @RequirePermissions('dispatch:read')
  @ApiOperation({ summary: 'Assignment history of a booking' }) @ApiOkResponse({ type: [AdminAssignmentDto] })
  async history(@Param('bookingId', ParseUUIDPipe) id: string) {
    const ids: Array<{ id: string }> = await this.ds.query(`SELECT id FROM booking_assignments WHERE booking_id = $1 ORDER BY assigned_at, id`, [id]);
    return Promise.all(ids.map((r) => this.assignments.getAdmin(r.id)));
  }

  @Post('dispatch/bookings/:bookingId/escalate') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('dispatch:assign')
  @ApiOperation({ summary: 'Escalate a booking in the dispatch queue', description: 'Marks the open dispatch request `escalated` so it appears in the exceptions view. It notifies nobody.' }) @ApiOkResponse({ type: EscalationResultDto })
  async escalate(@CurrentUser() p: AuthPrincipal, @Param('bookingId', ParseUUIDPipe) id: string, @Body() dto: EscalateDto) {
    return this.ds.transaction(async (m) => {
      if (!(await m.query(`SELECT 1 FROM bookings WHERE id = $1 AND booking_status = 'confirmed' FOR SHARE`, [id])).length) throw notFoundErr('BOOKING_NOT_FOUND', 'no confirmed booking found');
      const rid = await openRequestFor(m, id);
      await m.query(`UPDATE dispatch_requests SET status = 'escalated', notes = $2 WHERE id = $1 AND status IN ('open','escalated')`, [rid, safeText(dto.reason)]);
      await this.audit.record(m, { action: 'dispatch.escalated', actorUserId: p.userId, entityType: 'booking', entityId: id, reason: safeText(dto.reason) });
      return { bookingId: id, status: 'escalated' };
    });
  }

  @Get('assignments/:id') @RateLimit(60, 60) @RequirePermissions('dispatch:read')
  @ApiOperation({ summary: 'One assignment with its history' }) @ApiOkResponse({ type: AdminAssignmentDto })
  get(@Param('id', ParseUUIDPipe) id: string) { return this.assignments.getAdmin(id); }

  @Post('assignments/:id/reassign') @HttpCode(201) @RateLimit(10, 60) @RequirePermissions('dispatch:reassign') @RequireRecentAuth() @ApiHeader(KEY)
  @ApiOperation({ summary: 'Replace a live assignment with another driver and vehicle', description: 'Atomic: the old assignment is marked `replaced` and the new one offered in one transaction; if the new pair is refused nothing changes. Refused once the trip has started (409 TRIP_IN_PROGRESS).' }) @ApiOkResponse({ type: AdminAssignmentDto })
  reassign(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReassignDto, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) { return this.assignments.reassign(p, id, dto, key, ctx); }

  @Post('assignments/:id/cancel') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('dispatch:reassign') @RequireRecentAuth() @ApiHeader(KEY)
  @ApiOperation({ summary: 'Withdraw a live assignment', description: 'For an unavailable driver or vehicle or an operational exception. The booking returns to the dispatch queue; it is NOT cancelled.' }) @ApiOkResponse({ type: AdminAssignmentDto })
  cancel(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WithdrawDto, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) { return this.assignments.withdraw(p, id, dto.reason, key, ctx); }
}

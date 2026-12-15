import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/authorization/decorators';
import { paged } from '../dispatch/dispatch-dto-support';
import { DriverAssignmentDto, DriverAssignmentPage, DriverAssignmentsQuery, RejectAssignmentDto } from '../dispatch/dispatch.dto';
import { AssignmentsService } from './assignments.service';

const KEY = { name: 'Idempotency-Key', required: true, description: '8-128 characters (letters, digits, . _ : -). Reuse it when retrying.' };

/**
 * The driver's side of dispatch (Phase 15.4). A driver sees only their OWN assignments (another driver's id answers 404) and never the customer's
 * phone or e-mail. Accepting is re-validated by the database (driver, vehicle, documents, availability) and is refused after the answer deadline, if one is
 * configured, or once the assignment was replaced, withdrawn or the booking closed.
 */
@ApiTags('Driver: assignments')
@ApiBearerAuth()
@Controller('driver/assignments')
export class AssignmentsController {
  constructor(private readonly svc: AssignmentsService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('assignments:respond')
  @ApiOperation({ summary: 'My assignments', description: 'scope=offers: waiting for my answer. upcoming (default): offered or accepted and not finished. history: everything else.' }) @ApiOkResponse({ type: DriverAssignmentPage })
  async list(@CurrentUser() p: AuthPrincipal, @Query() q: DriverAssignmentsQuery) { return paged(await this.svc.listMine(p.userId, q.scope ?? 'upcoming', q.limit, q.skip), q); }

  @Get(':id') @RateLimit(60, 60) @RequirePermissions('assignments:respond')
  @ApiOperation({ summary: 'One of my assignments, with its status history' }) @ApiOkResponse({ type: DriverAssignmentDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getMine(p.userId, id); }

  @Post(':id/accept') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('assignments:respond') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Accept an offered assignment', description: 'Idempotent: accepting an accepted assignment returns it. 409 ASSIGNMENT_EXPIRED / ASSIGNMENT_NOT_OPEN / BOOKING_CLOSED; 422 ASSIGNMENT_BLOCKED when the driver or vehicle is no longer eligible.' }) @ApiOkResponse({ type: DriverAssignmentDto })
  accept(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Headers('idempotency-key') key: string | undefined) { return this.svc.accept(p, id, key); }

  @Post(':id/reject') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('assignments:respond') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Reject an offered assignment', description: 'A reason is required. The booking returns to the dispatch queue. An accepted assignment cannot be rejected: dispatch withdraws it.' }) @ApiOkResponse({ type: DriverAssignmentDto })
  reject(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectAssignmentDto, @Headers('idempotency-key') key: string | undefined) { return this.svc.reject(p, id, dto.reason, key); }
}

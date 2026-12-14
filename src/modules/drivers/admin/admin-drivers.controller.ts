import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { AdminDriversService } from './admin-drivers.service';
import { DriverDecisionDto, DriverDecisionResultDto, DriverDetailDto, DriverListDto, DriverListItemDto, DriverQueryDto, LicenceLookupDto, SetDriverPartnerDto } from './admin-driver.dto';
import type { DriverAction } from '../driver-transitions';

/** Administrative driver registry and approval (platform staff). Authentication status, approval and eligibility are independent. */
@ApiTags('Admin drivers')
@ApiBearerAuth()
@Controller('admin/drivers')
export class AdminDriversController {
  constructor(private readonly svc: AdminDriversService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('drivers:read')
  @ApiOperation({ summary: 'List drivers', description: 'Requires drivers:read. Bounded pagination (max 100), validated sort fields, deterministic order. Licence and document numbers are never returned or searchable here.' })
  @ApiOkResponse({ type: DriverListDto })
  list(@Query() q: DriverQueryDto) { return this.svc.list(q); }

  @Post('lookup') @HttpCode(200) @RateLimit(20, 60) @RequirePermissions('drivers:manage')
  @ApiOperation({ summary: 'Find a driver by exact licence number', description: 'Requires drivers:manage. Exact match through the keyed blind index; audited; 404 when nobody matches.' })
  @ApiOkResponse({ type: DriverListItemDto })
  lookup(@CurrentUser() p: AuthPrincipal, @Body() dto: LicenceLookupDto, @ClientCtx() ctx: ClientContext) { return this.svc.lookupByLicence(p, dto.licenceNumber, ctx); }

  @Get(':id') @RateLimit(120, 60) @RequirePermissions('drivers:read')
  @ApiOperation({ summary: 'Driver detail', description: 'Requires drivers:read. Eligibility is evaluated live (blockers and document gaps); the licence number is masked.' })
  @ApiOkResponse({ type: DriverDetailDto })
  get(@Param('id', ParseUUIDPipe) id: string) { return this.svc.get(id); }

  @Patch(':id') @RateLimit(30, 60) @RequirePermissions('drivers:manage') @RequireRecentAuth()
  @ApiOperation({ summary: "Set or clear the driver's fleet partner", description: 'Requires drivers:manage and recent step-up. Refused (409 DRIVER_HAS_COMMITMENTS) while the driver has live booking assignments or active standing vehicle assignments, and for rejected partners. Eligibility is re-evaluated.' })
  @ApiOkResponse({ type: DriverDetailDto })
  setPartner(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetDriverPartnerDto, @ClientCtx() ctx: ClientContext) { return this.svc.setPartner(p, id, dto.fleetPartnerId, ctx); }

  private decide(p: AuthPrincipal, id: string, action: DriverAction, dto: DriverDecisionDto, ctx: ClientContext) { return this.svc.decide(p, id, action, dto.reason, ctx); }

  @Post(':id/approve') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('drivers:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Approve a driver', description: 'Requires drivers:approve and recent step-up. under_review -> approved. 422 DRIVER_APPROVAL_BLOCKED lists what is missing (licence, required documents with clean scans and approval, active account, operational partner). Approval then makes the driver eligible only if the evaluation passes.' })
  @ApiOkResponse({ type: DriverDecisionResultDto })
  approve(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverDecisionDto, @ClientCtx() ctx: ClientContext) { return this.decide(p, id, 'approve', dto, ctx); }

  @Post(':id/request-changes') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('drivers:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Ask the driver to fix their submission', description: 'Requires drivers:approve, recent step-up and a reason. under_review -> changes_requested; the driver can then edit and resubmit.' })
  @ApiOkResponse({ type: DriverDecisionResultDto })
  requestChanges(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverDecisionDto, @ClientCtx() ctx: ClientContext) { return this.decide(p, id, 'request_changes', dto, ctx); }

  @Post(':id/reject') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('drivers:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Reject a driver', description: 'Requires drivers:approve, recent step-up and a reason. under_review or changes_requested -> rejected (final in this release).' })
  @ApiOkResponse({ type: DriverDecisionResultDto })
  reject(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverDecisionDto, @ClientCtx() ctx: ClientContext) { return this.decide(p, id, 'reject', dto, ctx); }

  @Post(':id/suspend') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('drivers:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Suspend an approved driver', description: 'Requires drivers:approve, recent step-up and a reason. approved -> suspended and ineligible for NEW assignments. Existing commitments are returned in the response and are never cancelled or reassigned.' })
  @ApiOkResponse({ type: DriverDecisionResultDto })
  suspend(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverDecisionDto, @ClientCtx() ctx: ClientContext) { return this.decide(p, id, 'suspend', dto, ctx); }

  @Post(':id/reinstate') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('drivers:approve') @RequireRecentAuth()
  @ApiOperation({ summary: 'Reinstate a suspended driver', description: 'Requires drivers:approve, recent step-up and a reason. suspended -> approved only if every approval requirement is met again (422 DRIVER_APPROVAL_BLOCKED otherwise); eligibility is re-evaluated, not assumed.' })
  @ApiOkResponse({ type: DriverDecisionResultDto })
  reinstate(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverDecisionDto, @ClientCtx() ctx: ClientContext) { return this.decide(p, id, 'reinstate', dto, ctx); }
}

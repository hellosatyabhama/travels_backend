import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions } from '../../auth/authorization/decorators';
import { DriverAvailabilityService } from './driver-availability.service';
import { DriverAvailabilityDto, SetAvailabilityDto } from './driver-availability.dto';

/** Uses the onboarding permission every driver keeps, so an ineligible driver can always go OFFLINE; going online is gated by live eligibility. */
@ApiTags('Driver self-service')
@ApiBearerAuth()
@Controller('driver/availability')
export class DriverAvailabilityController {
  constructor(private readonly svc: DriverAvailabilityService) {}

  @Get() @RateLimit(120, 60) @RequirePermissions('profile:manage')
  @ApiOperation({ summary: 'My availability, weekly windows and whether I can go online', description: '`canGoOnline` is evaluated live. `blockingDocuments` explains document problems (missing, expired, rejected, awaiting_review).' })
  @ApiOkResponse({ type: DriverAvailabilityDto })
  get(@CurrentUser() p: AuthPrincipal) { return this.svc.get(p); }

  @Put() @RateLimit(30, 60) @RequirePermissions('profile:manage')
  @ApiOperation({
    summary: 'Go online or offline and/or replace my weekly working windows',
    description: 'Send `status`, `windows` or both. Going online: 409 DRIVER_NOT_APPROVED, DOCUMENT_EXPIRED (lists the documents) or DRIVER_NOT_ELIGIBLE. Going offline is always allowed. Losing eligibility switches the driver offline; regaining it does not switch back online. Never affects assignments or bookings.',
  })
  @ApiOkResponse({ type: DriverAvailabilityDto })
  set(@CurrentUser() p: AuthPrincipal, @Body() dto: SetAvailabilityDto, @ClientCtx() ctx: ClientContext) { return this.svc.set(p, dto, ctx); }
}

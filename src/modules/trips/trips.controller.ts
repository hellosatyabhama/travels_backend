import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import type { AuthPrincipal } from '../auth/auth.types';
import { CurrentUser, RequirePermissions, RequireRecentAuth } from '../auth/authorization/decorators';
import { paged } from '../dispatch/dispatch-dto-support';
import { AdminTripDto, AdminTripPage, AdminTripsQuery, CompleteTripDto, CustomerTripDto, DriverTripDto, PickupCodeDto, StartTripDto, TripPage, TripReasonDto } from './trips.dto';
import { TripsService } from './trips.service';

/** The driver runs the trip by naming ACTIONS; the server decides the status and every timestamp. */
@ApiTags('Driver: trips')
@ApiBearerAuth()
@Controller('driver/trips')
export class DriverTripsController {
  constructor(private readonly svc: TripsService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('trips:execute') @ApiOperation({ summary: 'My trips in flight (accepted, en route, arrived, in progress)' }) @ApiOkResponse({ type: TripPage })
  async list(@CurrentUser() p: AuthPrincipal, @Query() q: PaginationDto) { return paged(await this.svc.listDriver(p.userId, q.limit, q.skip), q); }

  @Get(':id') @RateLimit(60, 60) @RequirePermissions('trips:execute') @ApiOperation({ summary: 'One of my trips' }) @ApiOkResponse({ type: DriverTripDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getDriver(p.userId, id); }

  @Post(':id/en-route') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('trips:execute')
  @ApiOperation({ summary: 'Set off for the pickup', description: 'driver_accepted → driver_en_route. Repeating it changes nothing.' }) @ApiOkResponse({ type: DriverTripDto })
  enRoute(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.enRoute(p, id); }

  @Post(':id/arrived') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('trips:execute')
  @ApiOperation({ summary: 'Arrived at the pickup', description: 'driver_en_route → driver_arrived. Issues the pickup code for the customer. 409 PICKUP_VERIFICATION_NOT_CONFIGURED when the server has no pickup key.' }) @ApiOkResponse({ type: DriverTripDto })
  arrived(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.arrived(p, id); }

  @Post(':id/start') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('trips:execute')
  @ApiOperation({ summary: 'Verify the pickup code and start the trip', description: 'driver_arrived → in_progress in one step. 409 PICKUP_CODE_INVALID (counts an attempt) / PICKUP_CODE_EXPIRED / PICKUP_CODE_LOCKED / PICKUP_CODE_NOT_ISSUED. There is no bypass. Repeating a successful start returns the trip.' }) @ApiOkResponse({ type: DriverTripDto })
  start(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartTripDto) { return this.svc.start(p, id, dto); }

  @Post(':id/complete') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('trips:execute')
  @ApiOperation({ summary: 'Complete the trip', description: 'in_progress → completed. Odometer, duration and remarks are evidence; no fare or charge is accepted from the client and none is created. Completing twice returns the same trip.' }) @ApiOkResponse({ type: DriverTripDto })
  complete(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CompleteTripDto) { return this.svc.complete(p, id, dto); }
}

@ApiTags('Customer: trips')
@ApiBearerAuth()
@Controller('trips/booking/:bookingId')
export class CustomerTripsController {
  constructor(private readonly svc: TripsService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('bookings:read_own')
  @ApiOperation({ summary: 'The trip of my booking', description: 'Status and times; the driver\'s first name and the vehicle once the driver accepted. No phone number.' }) @ApiOkResponse({ type: CustomerTripDto })
  get(@CurrentUser() p: AuthPrincipal, @Param('bookingId', ParseUUIDPipe) id: string) { return this.svc.getForCustomer(p.userId, id); }

  @Get('pickup-code') @RateLimit(20, 60) @RequirePermissions('bookings:read_own')
  @ApiOperation({ summary: 'My pickup code', description: 'Available once the driver has arrived. 409 PICKUP_CODE_NOT_AVAILABLE / PICKUP_CODE_EXPIRED / PICKUP_CODE_LOCKED.' }) @ApiOkResponse({ type: PickupCodeDto })
  code(@CurrentUser() p: AuthPrincipal, @Param('bookingId', ParseUUIDPipe) id: string) { return this.svc.customerCode(p.userId, id, false); }

  @Post('pickup-code/refresh') @HttpCode(200) @RateLimit(5, 60) @RequirePermissions('bookings:read_own')
  @ApiOperation({ summary: 'Get a new pickup code after the old one expired', description: '409 PICKUP_CODE_STILL_VALID while the current code is valid.' }) @ApiOkResponse({ type: PickupCodeDto })
  refresh(@CurrentUser() p: AuthPrincipal, @Param('bookingId', ParseUUIDPipe) id: string) { return this.svc.customerCode(p.userId, id, true); }
}

@ApiTags('Admin: trips')
@ApiBearerAuth()
@Controller('admin/trips')
export class AdminTripsController {
  constructor(private readonly svc: TripsService) {}

  @Get() @RateLimit(60, 60) @RequirePermissions('trips:read') @ApiOperation({ summary: 'Trips' }) @ApiOkResponse({ type: AdminTripPage })
  async list(@Query() q: AdminTripsQuery) { return paged(await this.svc.listAdmin({ status: q.status, bookingId: q.bookingId, limit: q.limit, offset: q.skip }), q); }

  @Get(':id') @RateLimit(60, 60) @RequirePermissions('trips:read') @ApiOperation({ summary: 'One trip with history, events and completion evidence', description: 'Pickup code metadata only: never the code or its verifier.' }) @ApiOkResponse({ type: AdminTripDto })
  get(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getAdmin(id); }

  @Post(':id/pickup-code/reissue') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('trips:manage') @RequireRecentAuth()
  @ApiOperation({ summary: 'Issue a new pickup code (lost or locked code)', description: 'The only staff power over pickup verification. There is no bypass. The customer reads the new code in their app.' }) @ApiOkResponse({ type: AdminTripDto })
  reissue(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TripReasonDto) { return this.svc.reissueCode(p, id, dto.reason); }

  @Post(':id/interrupt') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('trips:manage') @RequireRecentAuth()
  @ApiOperation({ summary: 'Interrupt a trip in progress', description: 'in_progress → interrupted (breakdown, emergency, abandoned). A reason is required. The booking and assignment are left as they are for staff to resolve.' }) @ApiOkResponse({ type: AdminTripDto })
  interrupt(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TripReasonDto) { return this.svc.interrupt(p, id, dto.reason); }
}

import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions, RequireRecentAuth } from '../../auth/authorization/decorators';
import { PagedDto } from '../../commercial/common';
import { AvailabilityDto, AvailabilityQuery, ExpireHoldsResultDto, PoolDto, PoolQuery, UpsertPoolDto } from '../inventory/inventory.dto';
import { HoldExpiryService } from '../inventory/hold-expiry.service';
import { InventoryService } from '../inventory/inventory.service';
import { BookingCancellationService } from './booking-cancellation.service';
import { BookingService } from './booking.service';
import { AdminBookingDto, AdminBookingQuery, AdminBookingSummaryDto, AdminCancelBookingDto, CancellationPreviewDto } from './booking.dto';

const AdminBookingPage = PagedDto(AdminBookingSummaryDto, 'AdminBookingPage');
const PoolPage = PagedDto(PoolDto, 'InventoryPoolPage');

/**
 * Booking and inventory administration. `bookings:read` to view, `bookings:cancel` to cancel (reason + recent authentication),
 * `inventory:read` / `inventory:manage` for pools and availability. There is deliberately NO endpoint that sets a booking's status,
 * confirms a payment or edits a booking's price: those are domain operations of the booking and payment services.
 */
@ApiTags('Admin: bookings and inventory')
@ApiBearerAuth()
@Controller('admin')
export class AdminBookingController {
  constructor(private readonly bookings: BookingService, private readonly cancel: BookingCancellationService, private readonly inventory: InventoryService, private readonly expiry: HoldExpiryService) {}

  @Get('bookings') @RateLimit(60, 60) @RequirePermissions('bookings:read') @ApiOperation({ summary: 'Search bookings', description: 'Filters: status, paymentStatus, customerId, vehicleCategoryId, serviceAreaId, pickup window, booking number (q). Newest first; deterministic.' }) @ApiOkResponse({ type: AdminBookingPage })
  list(@Query() q: AdminBookingQuery) { return this.bookings.adminList(q); }
  @Get('bookings/:id') @RateLimit(60, 60) @RequirePermissions('bookings:read') @ApiOperation({ summary: 'One booking with status history, reservations and promotion state' }) @ApiOkResponse({ type: AdminBookingDto })
  one(@Param('id', ParseUUIDPipe) id: string) { return this.bookings.adminGet(id); }
  @Get('bookings/:id/cancellation-preview') @RateLimit(60, 60) @RequirePermissions('bookings:read') @ApiOperation({ summary: 'What cancelling now would cost (estimate)' }) @ApiOkResponse({ type: CancellationPreviewDto })
  preview(@Param('id', ParseUUIDPipe) id: string) { return this.bookings.cancellationPreview(null, id); }
  @Post('bookings/:id/cancel') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('bookings:cancel') @RequireRecentAuth()
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: '8-128 characters; reuse it when retrying.' })
  @ApiOperation({ summary: 'Cancel a booking on the customer\'s behalf', description: 'Needs a reason. Releases inventory and the reserved promotion use; refund execution and any driver assignment are handled by their own phases.' }) @ApiOkResponse({ type: AdminBookingDto })
  async cancelBooking(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminCancelBookingDto, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) {
    await this.cancel.staffCancel(p, id, dto, key, ctx);
    return this.bookings.adminGet(id);
  }

  @Get('inventory/pools') @RateLimit(60, 60) @RequirePermissions('inventory:read') @ApiOperation({ summary: 'Inventory pools (category x area ceilings)' }) @ApiOkResponse({ type: PoolPage })
  pools(@Query() q: PoolQuery) { return this.inventory.listPools(q); }
  @Put('inventory/pools') @RateLimit(20, 60) @RequirePermissions('inventory:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Create or update a pool', description: 'Sets how many vehicles of a category may be promised at once in an area. Lowering it never cancels existing promises.' }) @ApiOkResponse({ type: PoolDto })
  upsertPool(@CurrentUser() p: AuthPrincipal, @Body() dto: UpsertPoolDto, @ClientCtx() ctx: ClientContext) { return this.inventory.upsertPool(p, dto, ctx); }
  @Get('inventory/availability') @RateLimit(60, 60) @RequirePermissions('inventory:read') @ApiOperation({ summary: 'Could one more unit be promised for this interval?' }) @ApiOkResponse({ type: AvailabilityDto })
  availability(@Query() q: AvailabilityQuery) { return this.inventory.availability(q); }
  @Post('inventory/expire-holds') @HttpCode(200) @RateLimit(5, 60) @RequirePermissions('inventory:manage') @RequireRecentAuth() @ApiOperation({ summary: 'Persist the expiry of lapsed holds now', description: 'The same bounded, idempotent sweep the optional background job runs. Lapsed holds never block inventory whether or not this is called.' }) @ApiOkResponse({ type: ExpireHoldsResultDto })
  expireHolds() { return this.expiry.runOnce(); }
}

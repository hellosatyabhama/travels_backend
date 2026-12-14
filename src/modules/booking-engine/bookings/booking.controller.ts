import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions } from '../../auth/authorization/decorators';
import { PagedDto } from '../../commercial/common';
import { BookingCancellationService } from './booking-cancellation.service';
import { BookingChangeService } from './booking-change.service';
import { BookingService } from './booking.service';
import { BookingDto, BookingQuery, CancelBookingDto, CancellationPreviewDto, CreateBookingDto, RescheduleBookingDto } from './booking.dto';

const BookingPage = PagedDto(BookingDto, 'BookingPage');
const KEY = { name: 'Idempotency-Key', required: true, description: '8-128 characters (letters, digits, . _ : -). Generate one per user action and reuse it when retrying: the same key with the same request returns the first result, the same key with a different request is refused.' };

/**
 * Customer bookings. Every route needs a signed-in customer. A booking is created from a quotation; nothing here takes payment, picks a
 * vehicle or a driver. State-changing calls need an Idempotency-Key header. Customers see only their own bookings (anything else is 404).
 * Amounts are integers in paise; instants are ISO-8601 with an offset; the business time zone is Asia/Kolkata.
 * Permissions: bookings:create (create), bookings:read_own (read), booking_changes:request (cancel and reschedule).
 */
@ApiTags('Customer: bookings')
@ApiBearerAuth()
@Controller('bookings')
export class BookingController {
  constructor(private readonly svc: BookingService, private readonly cancel: BookingCancellationService, private readonly change: BookingChangeService) {}

  @Post() @HttpCode(201) @RateLimit(10, 60) @RequirePermissions('bookings:create') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Create a booking from a quotation', description: 'Copies the quotation\'s price, re-checks that the category is still offerable, holds one unit of inventory until `paymentDeadline` and reserves the quotation\'s promotion. One quotation makes one booking.' })
  @ApiCreatedResponse({ type: BookingDto })
  async create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreateBookingDto, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) {
    return (await this.svc.create(p, dto, key, ctx)).body;
  }

  @Get() @RateLimit(60, 60) @RequirePermissions('bookings:read_own') @ApiOperation({ summary: 'My bookings (newest first)' }) @ApiOkResponse({ type: BookingPage })
  mine(@CurrentUser() p: AuthPrincipal, @Query() q: BookingQuery) { return this.svc.listMine(p.userId, q); }

  @Get(':id') @RateLimit(60, 60) @RequirePermissions('bookings:read_own') @ApiOperation({ summary: 'One of my bookings', description: 'Another customer\'s booking answers 404.' }) @ApiOkResponse({ type: BookingDto })
  one(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getMine(p.userId, id); }

  @Get(':id/cancellation-preview') @RateLimit(60, 60) @RequirePermissions('bookings:read_own') @ApiOperation({ summary: 'What cancelling now would cost (estimate)', description: 'From the terms frozen on the booking. Nothing is changed and no refund is executed.' }) @ApiOkResponse({ type: CancellationPreviewDto })
  preview(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.svc.cancellationPreview(p.userId, id); }

  @Post(':id/cancel') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('booking_changes:request') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Cancel my booking', description: 'Until the pickup. Releases the inventory and any reserved promotion use and records the refund eligibility; no refund is executed here.' }) @ApiOkResponse({ type: BookingDto })
  async cancelMine(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelBookingDto, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) {
    return (await this.cancel.customerCancel(p, id, dto, key, ctx)).body;
  }

  @Post(':id/reschedule') @HttpCode(201) @RateLimit(10, 60) @RequirePermissions('booking_changes:request') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Move a confirmed booking to a new pickup time', description: 'The journey keeps its duration and price. If the policy charges a fee the change waits for payment (see `changes`); otherwise it applies at once. The original dates stay protected until the new ones are secured.' }) @ApiCreatedResponse({ type: BookingDto })
  async reschedule(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleBookingDto, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) {
    return (await this.change.reschedule(p, id, dto, key, ctx)).body;
  }
}

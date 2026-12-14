import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { ClientCtx, CurrentUser, RequirePermissions } from '../auth/authorization/decorators';
import { BookingRefQuery, CreatePaymentOrderDto, CustomerRefundsDto, PaymentCheckoutDto, PaymentHistoryDto, PaymentStatusDto, PaymentSummaryDto, RefundRequestResultDto, RequestRefundDto, VerifyPaymentDto, VerifyResultDto } from './payment.dto';
import { PaymentOrderService } from './payment-order.service';
import { PaymentVerificationService } from './payment-verification.service';
import { RefundService } from './refund.service';

const KEY = { name: 'Idempotency-Key', required: true, description: '8-128 characters (letters, digits, . _ : -). Generate one per user action and reuse it when retrying.' };

/**
 * Customer payments. Every route needs a signed-in customer and only ever shows the customer's own bookings (anything else is 404).
 * The payable amount is decided by the server from the booking: no route accepts an amount, a status or a "payment succeeded" flag.
 * Amounts are integers in paise; instants are ISO-8601 with an offset. The mobile app's own success callback never confirms a booking:
 * it asks the server to verify (POST /payments/verify), and only the server's answer, or a later GET, says what happened.
 * Permissions: payments:pay (payments), bookings:read_own (refund status), booking_changes:request (asking for the refund a cancellation entitles to).
 */
@ApiTags('Customer: payments')
@ApiBearerAuth()
@Controller()
export class PaymentController {
  constructor(private readonly orders: PaymentOrderService, private readonly verification: PaymentVerificationService, private readonly refunds: RefundService) {}

  @Get('payments/summary') @RateLimit(60, 60) @RequirePermissions('payments:pay')
  @ApiOperation({ summary: 'What this booking owes and has paid', description: 'The only source of the amount to pay. `obligations` lists the amount due now (advance or full), the outstanding balance and any reschedule fee awaiting payment.' }) @ApiOkResponse({ type: PaymentSummaryDto })
  summary(@CurrentUser() p: AuthPrincipal, @Query() q: BookingRefQuery) { return this.orders.summary(p.userId, q.bookingId); }

  @Post('payments/orders') @HttpCode(201) @RateLimit(20, 60) @RequirePermissions('payments:pay') @ApiHeader(KEY)
  @ApiOperation({ summary: 'Start a payment', description: 'Creates (or returns the existing) payment order for one obligation and returns what the provider checkout needs. Safe to repeat: the same obligation never gets two live orders. 503 `PAYMENT_PROVIDER_DISABLED` while online payments are off; 503 `PAYMENT_PROVIDER_UNAVAILABLE` when the provider did not answer (retry with the same key; the outcome is checked, never blindly repeated).' }) @ApiCreatedResponse({ type: PaymentCheckoutDto })
  async create(@CurrentUser() p: AuthPrincipal, @Body() dto: CreatePaymentOrderDto, @Headers('idempotency-key') key: string | undefined, @ClientCtx() ctx: ClientContext) { return (await this.orders.create(p, dto, key, ctx)).body; }

  @Get('payments/orders') @RateLimit(60, 60) @RequirePermissions('payments:pay')
  @ApiOperation({ summary: 'Payment history of a booking' }) @ApiOkResponse({ type: PaymentHistoryDto })
  history(@CurrentUser() p: AuthPrincipal, @Query() q: BookingRefQuery) { return this.orders.historyMine(p.userId, q.bookingId); }

  @Get('payments/orders/:id') @RateLimit(60, 60) @RequirePermissions('payments:pay')
  @ApiOperation({ summary: 'Authoritative status of one payment', description: 'Poll this after the provider checkout returns. Trust this, not the checkout callback.' }) @ApiOkResponse({ type: PaymentStatusDto })
  one(@CurrentUser() p: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) { return this.orders.getMine(p.userId, id); }

  @Post('payments/verify') @HttpCode(200) @RateLimit(30, 60) @RequirePermissions('payments:pay')
  @ApiOperation({ summary: 'Ask the server to verify a completed checkout', description: 'Send the identifiers and signature the provider checkout returned. The server verifies the signature, asks the provider for the real payment and applies it; repeating the call is safe. `result` says what was established; a booking is confirmed only when `result` is `confirmed`.' }) @ApiOkResponse({ type: VerifyResultDto })
  verify(@CurrentUser() p: AuthPrincipal, @Body() dto: VerifyPaymentDto, @ClientCtx() ctx: ClientContext) { return this.verification.verify(p, dto, ctx); }

  @Get('refunds') @RateLimit(60, 60) @RequirePermissions('bookings:read_own')
  @ApiOperation({ summary: 'Refund status and eligibility of a cancelled booking' }) @ApiOkResponse({ type: CustomerRefundsDto })
  myRefunds(@CurrentUser() p: AuthPrincipal, @Query() q: BookingRefQuery) { return this.refunds.listMine(p.userId, q.bookingId); }

  @Post('refunds') @HttpCode(200) @RateLimit(10, 60) @RequirePermissions('booking_changes:request')
  @ApiOperation({ summary: 'Ask for the refund a cancellation entitles you to', description: 'The amount is calculated by the server from the terms frozen on the booking. This only REQUESTS the refund: staff approve it and the provider executes it. Repeating the request returns the same refund(s).' }) @ApiOkResponse({ type: RefundRequestResultDto })
  requestRefund(@CurrentUser() p: AuthPrincipal, @Body() dto: RequestRefundDto, @ClientCtx() ctx: ClientContext) { return this.refunds.requestForCancellation(dto.bookingId, { userId: p.userId, ownerOnly: true }, ctx); }
}

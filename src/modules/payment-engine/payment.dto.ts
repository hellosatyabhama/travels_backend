import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, MinLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { PageMetaDto } from '../commercial/common';

export const PURPOSES = ['advance', 'full', 'balance', 'change'] as const;
const money = (d: string) => ({ type: Number, description: `${d} Integer paise (1 rupee = 100 paise).` });

// ---------------- requests ----------------
export class CreatePaymentOrderDto {
  @ApiProperty({ description: 'The booking to pay for. The AMOUNT is never sent: the server derives it from the booking.' }) @IsUUID() bookingId: string;
  @ApiProperty({ enum: PURPOSES, description: 'advance/full: the amount due to confirm a booking. balance: the outstanding balance of a confirmed booking. change: the fee of a reschedule awaiting payment.' }) @IsIn(PURPOSES as unknown as string[]) purpose: (typeof PURPOSES)[number];
  @ApiPropertyOptional({ description: 'Required for purpose `change`: the change request awaiting its fee.' }) @IsOptional() @IsUUID() changeRequestId?: string;
}
export class VerifyPaymentDto {
  @ApiProperty() @IsUUID() paymentOrderId: string;
  @ApiProperty({ description: 'The provider order id returned when the payment was created.' }) @IsString() @Length(6, 100) @Matches(/^[A-Za-z0-9_]+$/) providerOrderId: string;
  @ApiProperty({ description: 'The provider payment id the checkout returned.' }) @IsString() @Length(6, 100) @Matches(/^[A-Za-z0-9_]+$/) providerPaymentId: string;
  @ApiProperty({ description: 'The signature the checkout returned (64 hexadecimal characters). It is checked by the server; it is not proof of payment on its own.' }) @IsString() @Matches(/^[0-9a-fA-F]{64}$/) signature: string;
}
export class BookingRefQuery { @ApiProperty() @IsUUID() bookingId: string; }
export class RequestRefundDto { @ApiProperty({ description: 'A cancelled booking of yours. The amount is calculated by the server from the cancellation terms.' }) @IsUUID() bookingId: string; }
export class AdminRequestRefundDto extends RequestRefundDto {}
export class NoteDto { @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string; }
export class ReasonDto { @ApiProperty({ minLength: 5, maxLength: 500 }) @IsString() @MinLength(5) @MaxLength(500) reason: string; }
export class CloseExceptionDto {
  @ApiProperty({ enum: ['settled', 'refunded', 'accepted'], description: '`settled` needs the payment allocated; `refunded` needs every refund of the case completed by the provider; `accepted` is for information-only cases.' }) @IsIn(['settled', 'refunded', 'accepted']) resolution: 'settled' | 'refunded' | 'accepted';
  @ApiProperty({ minLength: 5, maxLength: 1000 }) @IsString() @MinLength(5) @MaxLength(1000) note: string;
}
export class ExceptionRefundDto { @ApiProperty({ minLength: 5, maxLength: 500 }) @IsString() @MinLength(5) @MaxLength(500) note: string; }
export class RunReconciliationDto { @ApiProperty({ example: '2026-12-12', description: 'The business day (Asia/Kolkata) to reconcile.' }) @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) day: string; }
export class NoteRequiredDto { @ApiProperty({ minLength: 5, maxLength: 1000 }) @IsString() @MinLength(5) @MaxLength(1000) note: string; }

const ORDER_STATUSES = ['created', 'pending', 'partially_paid', 'paid', 'failed', 'expired', 'cancelled'];
export class AdminPaymentQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ORDER_STATUSES }) @IsOptional() @IsIn(ORDER_STATUSES) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
  @ApiPropertyOptional({ enum: ['advance', 'full', 'balance', 'change', 'cancellation_charge'] }) @IsOptional() @IsIn(['advance', 'full', 'balance', 'change', 'cancellation_charge']) purpose?: string;
  @ApiPropertyOptional({ description: 'An exact provider order id or provider payment id.' }) @IsOptional() @IsString() @Length(6, 100) q?: string;
}
export class ExceptionQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ['open', 'refund_requested', 'resolved'] }) @IsOptional() @IsIn(['open', 'refund_requested', 'resolved']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
}
export class RefundQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ['requested', 'approved', 'rejected', 'processing', 'succeeded', 'failed'] }) @IsOptional() @IsIn(['requested', 'approved', 'rejected', 'processing', 'succeeded', 'failed']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
}
export class ReconItemQuery extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() runId?: string;
  @ApiPropertyOptional({ enum: ['matched', 'amount_mismatch', 'missing_internal', 'missing_provider', 'resolved'] }) @IsOptional() @IsIn(['matched', 'amount_mismatch', 'missing_internal', 'missing_provider', 'resolved']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) reason?: string;
}
export class WebhookQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ['received', 'processing', 'processed', 'ignored', 'failed', 'parked'] }) @IsOptional() @IsIn(['received', 'processing', 'processed', 'ignored', 'failed', 'parked']) status?: string;
}

// ---------------- responses ----------------
export class PaymentCheckoutDto {
  @ApiProperty() paymentOrderId: string; @ApiProperty() bookingId: string; @ApiProperty({ enum: PURPOSES }) purpose: string;
  @ApiProperty({ enum: ORDER_STATUSES }) status: string; @ApiProperty({ example: 'razorpay' }) provider: string;
  @ApiProperty({ nullable: true, type: String, description: 'The PUBLIC key id for the provider checkout (never a secret).' }) providerKeyId: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Pass this to the provider checkout.' }) providerOrderId: string | null;
  @ApiProperty(money('The amount to pay.')) amountMinor: number; @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ nullable: true, type: String }) expiresAt: string | null;
}
export class ObligationDto {
  @ApiProperty({ enum: PURPOSES }) purpose: string; @ApiProperty(money('Total of this obligation.')) amountMinor: number; @ApiProperty(money('Already paid toward it.')) paidMinor: number; @ApiProperty(money('Still to pay.')) dueMinor: number;
  @ApiProperty({ nullable: true, type: String }) deadlineAt: string | null; @ApiProperty({ nullable: true, type: String }) changeRequestId: string | null;
}
export class OpenOrderDto { @ApiProperty() paymentOrderId: string; @ApiProperty() purpose: string; @ApiProperty({ nullable: true, type: String }) changeRequestId: string | null; @ApiProperty() status: string; }
export class PaymentSummaryDto {
  @ApiProperty() bookingId: string; @ApiProperty() currency: string; @ApiProperty() bookingStatus: string; @ApiProperty() paymentStatus: string;
  @ApiProperty(money('Booking total.')) totalMinor: number; @ApiProperty(money('Required to confirm.')) amountDueNowMinor: number;
  @ApiProperty(money('Refunds completed.')) refundedMinor: number; @ApiProperty(money('Refunds requested, approved or in progress.')) refundPendingMinor: number;
  @ApiProperty({ type: [ObligationDto] }) obligations: ObligationDto[]; @ApiProperty({ type: [OpenOrderDto] }) openOrders: OpenOrderDto[];
  @ApiProperty({ description: 'False when online payments are not enabled.' }) providerEnabled: boolean;
}
export class AttemptDto { @ApiProperty() number: number; @ApiProperty() method: string; @ApiProperty() status: string; @ApiProperty({ nullable: true, type: String }) failureCode: string | null; @ApiProperty() initiatedAt: string; @ApiProperty({ nullable: true, type: String }) completedAt: string | null; }
export class CaptureDto { @ApiProperty() id: string; @ApiProperty(money('Captured.')) amountMinor: number; @ApiProperty() status: string; @ApiProperty() allocated: boolean; @ApiProperty() at: string; }
export class PaymentStatusDto {
  @ApiProperty() paymentOrderId: string; @ApiProperty() bookingId: string; @ApiProperty({ enum: PURPOSES }) purpose: string; @ApiProperty({ enum: ORDER_STATUSES }) status: string;
  @ApiProperty(money('Order amount.')) amountMinor: number; @ApiProperty() currency: string; @ApiProperty({ nullable: true, type: String }) expiresAt: string | null; @ApiProperty() createdAt: string;
  @ApiProperty({ type: [AttemptDto] }) attempts: AttemptDto[]; @ApiProperty({ type: [CaptureDto] }) captures: CaptureDto[];
}
export class PaymentHistoryDto { @ApiProperty({ type: [PaymentStatusDto] }) items: PaymentStatusDto[]; }
export class VerifyResultDto {
  @ApiProperty() paymentOrderId: string; @ApiProperty() bookingId: string;
  @ApiProperty({ enum: ['confirmed', 'applied', 'paid', 'partially_paid', 'authorized', 'failed', 'pending', 'needs_review', 'settlement_pending'], description: 'What the SERVER established. `confirmed` means the booking is confirmed; `needs_review` means the money was received but could not be applied (support will resolve it, nothing is lost); `settlement_pending` means it was received and is being applied.' }) result: string;
  @ApiProperty() providerStatus: string; @ApiProperty() orderStatus: string; @ApiProperty() bookingStatus: string; @ApiProperty() paymentStatus: string; @ApiProperty(money('Order amount.')) amountMinor: number;
}
export class RefundDto {
  @ApiProperty() id: string; @ApiProperty() bookingId: string; @ApiProperty(money('Refund amount.')) amountMinor: number; @ApiProperty() currency: string;
  @ApiProperty({ enum: ['requested', 'approved', 'rejected', 'processing', 'succeeded', 'failed'] }) status: string; @ApiProperty() reason: string; @ApiProperty() requestedAt: string; @ApiProperty() updatedAt: string;
}
export class RefundCaptureDto { @ApiProperty() transactionId: string; @ApiProperty(money('Still refundable from this payment.')) remainingMinor: number; }
export class RefundEligibilityDto {
  @ApiProperty() bookingId: string; @ApiProperty({ nullable: true, type: String }) cancellationId: string | null; @ApiProperty({ nullable: true, type: String, enum: ['full', 'partial', 'none'] }) refundEligibility: string | null;
  @ApiProperty(money('What the cancellation terms allow.')) policyRefundableMinor: number; @ApiProperty(money('Already requested.')) alreadyRequestedMinor: number; @ApiProperty(money('Can still be requested.')) eligibleMinor: number;
  @ApiProperty({ type: [RefundCaptureDto] }) captures: RefundCaptureDto[];
}
export class CustomerRefundsDto { @ApiProperty({ type: RefundEligibilityDto }) eligibility: RefundEligibilityDto; @ApiProperty({ type: [RefundDto] }) items: RefundDto[]; }
export class RefundRequestResultDto { @ApiProperty({ description: 'False when the same request had already been made (nothing new was created).' }) created: boolean; @ApiProperty({ type: [RefundDto] }) items: RefundDto[]; }
export class AdminRefundDto extends RefundDto {
  @ApiProperty() paymentTransactionId: string; @ApiProperty({ nullable: true, type: String }) cancellationId: string | null; @ApiProperty({ nullable: true, type: String }) requestedBy: string | null; @ApiProperty({ nullable: true, type: String }) approvedBy: string | null; @ApiProperty({ nullable: true, type: String }) approvedAt: string | null; @ApiProperty() attempts: number;
  @ApiPropertyOptional({ type: [Object] }) history?: object[]; @ApiPropertyOptional({ type: [Object] }) executions?: object[];
}
export class AdminPaymentOrderDto {
  @ApiProperty() id: string; @ApiProperty() bookingId: string; @ApiProperty({ nullable: true, type: String }) changeRequestId: string | null; @ApiProperty() purpose: string; @ApiProperty() status: string;
  @ApiProperty(money('Order amount.')) amountMinor: number; @ApiProperty() currency: string; @ApiProperty() provider: string; @ApiProperty({ nullable: true, type: String }) providerOrderId: string | null; @ApiProperty({ nullable: true, type: String }) expiresAt: string | null; @ApiProperty() createdAt: string;
  @ApiPropertyOptional({ type: [Object] }) attempts?: object[]; @ApiPropertyOptional({ type: [Object] }) transactions?: object[]; @ApiPropertyOptional({ type: [Object] }) history?: object[]; @ApiPropertyOptional({ type: [Object] }) exceptions?: object[];
}
export class PaymentExceptionDto {
  @ApiProperty() id: string; @ApiProperty() bookingId: string; @ApiProperty({ nullable: true, type: String }) paymentOrderId: string | null; @ApiProperty({ nullable: true, type: String }) paymentTransactionId: string | null; @ApiProperty({ nullable: true, type: String }) changeRequestId: string | null;
  @ApiProperty() kind: string; @ApiProperty({ enum: ['open', 'refund_requested', 'resolved'] }) status: string; @ApiProperty(money('Money concerned.')) amountMinor: number; @ApiProperty() currency: string; @ApiProperty() reasonCode: string;
  @ApiProperty({ nullable: true, type: String }) resolution: string | null; @ApiProperty({ nullable: true, type: String }) resolutionNote: string | null; @ApiProperty({ nullable: true, type: String }) resolvedBy: string | null; @ApiProperty({ nullable: true, type: String }) resolvedAt: string | null;
  @ApiProperty() openedAt: string; @ApiProperty({ type: [String] }) refundIds: string[];
}
export class RetryResultDto { @ApiProperty() outcome: string; @ApiProperty({ type: PaymentExceptionDto }) exception: PaymentExceptionDto; }
export class ReconciliationRunDto { @ApiProperty() id: string; @ApiProperty() provider: string; @ApiProperty({ example: '2026-12-12' }) day: string; @ApiProperty() status: string; @ApiProperty({ nullable: true, type: Number }) providerTotalMinor: number | null; @ApiProperty({ nullable: true, type: Number }) internalTotalMinor: number | null; @ApiProperty({ nullable: true, type: String }) completedAt: string | null; }
export class ReconciliationReportDto { @ApiProperty() runId: string; @ApiProperty() status: string; @ApiProperty() items: number; @ApiProperty() discrepancies: number; @ApiProperty(money('Provider total.')) providerTotalMinor: number; @ApiProperty(money('Internal total.')) internalTotalMinor: number; @ApiProperty({ description: 'True when the page limit stopped the read; the missing-at-provider check is skipped then.' }) truncated: boolean; }
export class ReconciliationItemDto {
  @ApiProperty() id: string; @ApiProperty() runId: string; @ApiProperty() providerReference: string; @ApiProperty() matchStatus: string; @ApiProperty({ nullable: true, type: String }) reasonCode: string | null;
  @ApiProperty({ nullable: true, type: Number }) providerAmountMinor: number | null; @ApiProperty({ nullable: true, type: Number }) internalAmountMinor: number | null; @ApiProperty({ nullable: true, type: String }) paymentTransactionId: string | null; @ApiProperty({ nullable: true, type: String }) refundTransactionId: string | null;
  @ApiProperty({ nullable: true, type: String }) resolvedBy: string | null; @ApiProperty({ nullable: true, type: String }) resolvedAt: string | null; @ApiProperty({ nullable: true, type: String }) notes: string | null;
}
export class ItemRetryResultDto { @ApiProperty() outcome: string; @ApiProperty({ type: ReconciliationItemDto }) item: ReconciliationItemDto; }
export class WebhookEventDto { @ApiProperty() id: string; @ApiProperty() provider: string; @ApiProperty() eventId: string; @ApiProperty() eventType: string; @ApiProperty() status: string; @ApiProperty() attempts: number; @ApiProperty({ nullable: true, type: String }) outcome: string | null; @ApiProperty() receivedAt: string; @ApiProperty({ nullable: true, type: String }) processedAt: string | null; }
export class WebhookAckDto { @ApiProperty() received: boolean; @ApiProperty() duplicate: boolean; }
export class WebhookReplayDto { @ApiProperty() outcome: string; }

function page<T>(item: new () => T, name: string) {
  class P { @ApiProperty({ type: [item] }) items: T[]; @ApiProperty({ type: PageMetaDto }) pagination: PageMetaDto; }
  Object.defineProperty(P, 'name', { value: name });
  return P;
}
export const AdminPaymentPage = page(AdminPaymentOrderDto, 'AdminPaymentPage');
export const PaymentExceptionPage = page(PaymentExceptionDto, 'PaymentExceptionPage');
export const AdminRefundPage = page(AdminRefundDto, 'AdminRefundPage');
export const ReconciliationRunPage = page(ReconciliationRunDto, 'ReconciliationRunPage');
export const ReconciliationItemPage = page(ReconciliationItemDto, 'ReconciliationItemPage');
export const WebhookEventPage = page(WebhookEventDto, 'WebhookEventPage');

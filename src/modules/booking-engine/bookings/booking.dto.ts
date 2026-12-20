import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { CleanText } from '../../customers/dto/transforms';
import { AdminListQuery } from '../../commercial/common';
import { MINOR } from '../../../common/swagger/minor-units';

export const BOOKING_STATUSES = ['draft', 'pending_payment', 'awaiting_confirmation', 'confirmed', 'completed', 'cancelled', 'expired', 'no_show'] as const;
export const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid', 'refund_pending', 'partially_refunded', 'refunded'] as const;
export const CANCEL_REASONS = ['customer_request', 'ops_unable_to_fulfil', 'driver_unavailable', 'payment_failed', 'no_show', 'duplicate', 'other'] as const;

export class CreateBookingDto {
  @ApiProperty({ description: 'The quotation to book. The booking copies its price snapshot; nothing is recalculated and no price is accepted from the client.' }) @IsUUID() quoteId: string;
  @ApiPropertyOptional({ description: 'Free text for the operations team (max 500 characters).' }) @IsOptional() @CleanText() @IsString() @MaxLength(500) specialInstructions?: string;
}
export class CancelBookingDto {
  @ApiPropertyOptional({ enum: CANCEL_REASONS, default: 'customer_request', description: 'Customers may only use customer_request or other.' }) @IsOptional() @IsIn(CANCEL_REASONS) reasonCode?: (typeof CANCEL_REASONS)[number];
  @ApiPropertyOptional({ description: 'Optional for customers, required (5+ characters) for staff.' }) @IsOptional() @CleanText() @IsString() @MaxLength(500) reasonDetail?: string;
}
export class AdminCancelBookingDto {
  @ApiPropertyOptional({ enum: CANCEL_REASONS, default: 'ops_unable_to_fulfil' }) @IsOptional() @IsIn(CANCEL_REASONS) reasonCode?: (typeof CANCEL_REASONS)[number];
  @ApiProperty({ description: 'Why staff are cancelling (audited, 5+ characters).' }) @CleanText() @IsString() @MinLength(5) @MaxLength(500) reasonDetail: string;
}
export class RescheduleBookingDto {
  @ApiProperty({ description: 'The new pickup instant (ISO-8601 with an offset). The journey keeps its duration and its price.' }) @IsISO8601({ strict: true }) newPickupAt: string;
  @ApiPropertyOptional({ description: 'Optional note for operations.' }) @IsOptional() @CleanText() @IsString() @MaxLength(500) note?: string;
}
export class BookingQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: BOOKING_STATUSES }) @IsOptional() @IsIn(BOOKING_STATUSES) status?: (typeof BOOKING_STATUSES)[number];
}
export class AdminBookingQuery extends BookingQuery {
  @ApiPropertyOptional({ enum: PAYMENT_STATUSES }) @IsOptional() @IsIn(PAYMENT_STATUSES) paymentStatus?: (typeof PAYMENT_STATUSES)[number];
  @ApiPropertyOptional() @IsOptional() @IsUUID() customerId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vehicleCategoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional({ description: 'Pickup at or after (ISO-8601).' }) @IsOptional() @IsISO8601({ strict: true }) pickupFrom?: string;
  @ApiPropertyOptional({ description: 'Pickup before (ISO-8601).' }) @IsOptional() @IsISO8601({ strict: true }) pickupTo?: string;
}

export class BookingStopDto {
  @ApiProperty() sequence: number; @ApiProperty({ enum: ['pickup', 'stop', 'drop', 'return_pickup'] }) type: string; @ApiProperty() address: string; @ApiProperty({ type: String, nullable: true }) plannedAt: string | null;
}
export class BookingFareLineDto {
  @ApiProperty() description: string; @ApiProperty({ enum: ['charge', 'discount', 'tax'] }) kind: string; @ApiProperty({ ...MINOR, description: 'Paise.' }) amountMinor: number; @ApiProperty() countsTowardTotal: boolean;
}
export class CancellationTierDto {
  @ApiProperty() fromHoursBeforePickup: number; @ApiProperty({ type: Number, nullable: true }) untilHoursBeforePickup: number | null;
  @ApiProperty({ enum: ['none', 'flat', 'percent_of_total', 'percent_of_paid'] }) chargeType: string;
  @ApiProperty({ ...MINOR, nullable: true, description: 'Paise (flat charges).' }) chargeAmountMinor: number | null; @ApiProperty({ type: Number, nullable: true, description: 'Basis points.' }) chargeBps: number | null;
  @ApiProperty({ description: 'Share of the amount paid (after the charge) that is refundable, basis points.' }) refundableBps: number;
}
export class BookingHoldDto {
  @ApiProperty({ enum: ['active', 'converted', 'released', 'expired'] }) status: string; @ApiProperty() expiresAt: string;
  @ApiProperty({ description: 'True once expiresAt has passed, even if the background job has not recorded it yet. An expired hold cannot be paid or confirmed.' }) lapsed: boolean;
}
export class BookingCancellationDto {
  @ApiProperty() id: string; @ApiProperty() reasonCode: string; @ApiProperty() cancelledBy: string; @ApiProperty() cancelledAt: string;
  @ApiProperty({ description: 'Hours between the cancellation and the pickup.' }) hoursBeforePickup: number;
  @ApiProperty({ ...MINOR, description: 'Paise kept as the cancellation charge.' }) chargeMinor: number; @ApiProperty({ ...MINOR, description: 'Paise eligible for refund. A refund is NOT executed by this phase.' }) refundableMinor: number;
  @ApiProperty({ enum: ['full', 'partial', 'none'] }) refundEligibility: string; @ApiProperty() status: string;
}
export class BookingChangeDto {
  @ApiProperty() id: string; @ApiProperty() changeType: string;
  @ApiProperty({ enum: ['quoted', 'pending_payment', 'pending_approval', 'approved', 'applied', 'rejected', 'failed', 'expired', 'cancelled'] }) status: string;
  @ApiProperty() originalPickupAt: string; @ApiProperty() newPickupAt: string;
  @ApiProperty({ ...MINOR, description: 'Paise the customer must pay before the change applies (0 = applied immediately).' }) amountDueMinor: number; @ApiProperty({ type: String, nullable: true }) expiresAt: string | null;
  @ApiProperty() createdAt: string; @ApiProperty({ type: String, nullable: true }) appliedAt: string | null;
}
export class BookingDto {
  @ApiProperty() id: string; @ApiProperty({ example: 'SB4F7K2Q9XA1' }) bookingNumber: string;
  @ApiProperty({ enum: BOOKING_STATUSES }) status: string; @ApiProperty({ enum: PAYMENT_STATUSES }) paymentStatus: string;
  @ApiProperty() quoteId: string; @ApiProperty() serviceTypeId: string; @ApiProperty() serviceAreaId: string; @ApiProperty() vehicleCategoryId: string;
  @ApiProperty() passengerCount: number; @ApiProperty() largeLuggageCount: number; @ApiProperty() smallLuggageCount: number;
  @ApiProperty() pickupAt: string; @ApiProperty() endAt: string; @ApiProperty({ example: 'Asia/Kolkata' }) businessTimezone: string;
  @ApiProperty() currency: string; @ApiProperty({ ...MINOR, description: 'Paise.' }) subtotalMinor: number; @ApiProperty({ ...MINOR, description: 'Paise.' }) discountMinor: number; @ApiProperty({ ...MINOR, description: 'Paise.' }) taxMinor: number; @ApiProperty({ ...MINOR, description: 'Paise.' }) totalMinor: number;
  @ApiProperty({ ...MINOR, description: 'Paise payable now to secure the booking (the advance fixed by the quotation).' }) amountDueNowMinor: number;
  @ApiProperty({ ...MINOR, description: 'Paise captured and allocated to this booking so far.' }) paidMinor: number; @ApiProperty({ ...MINOR, description: 'total - paid, never below 0.' }) outstandingMinor: number;
  @ApiProperty({ type: String, nullable: true, description: 'Pay by this instant (the inventory hold expiry) or the booking lapses. Null once the booking is no longer awaiting payment.' }) paymentDeadline: string | null;
  @ApiProperty({ type: BookingHoldDto, nullable: true }) hold: BookingHoldDto | null;
  @ApiProperty({ type: String, nullable: true }) specialInstructions: string | null;
  @ApiProperty({ type: [BookingStopDto] }) stops: BookingStopDto[]; @ApiProperty({ type: [BookingFareLineDto] }) fareLines: BookingFareLineDto[];
  @ApiProperty({ type: [CancellationTierDto], description: 'The cancellation terms frozen when the booking was made.' }) cancellationConditions: CancellationTierDto[];
  @ApiProperty({ type: String, nullable: true, description: 'Text the customer accepted when booking.' }) cancellationAcknowledgement: string | null;
  @ApiProperty({ type: BookingCancellationDto, nullable: true }) cancellation: BookingCancellationDto | null;
  @ApiProperty({ type: [BookingChangeDto] }) changes: BookingChangeDto[];
  @ApiProperty() createdAt: string; @ApiProperty({ type: String, nullable: true }) confirmedAt: string | null; @ApiProperty({ type: String, nullable: true }) cancelledAt: string | null;
}
export class AdminBookingHistoryDto {
  @ApiProperty({ type: String, nullable: true }) from: string | null; @ApiProperty() to: string; @ApiProperty() actorType: string; @ApiProperty({ type: String, nullable: true }) reason: string | null; @ApiProperty() occurredAt: string;
}
export class AdminBookingReservationDto {
  @ApiProperty() id: string; @ApiProperty() status: string; @ApiProperty() units: number; @ApiProperty() startsAt: string; @ApiProperty() endsAt: string; @ApiProperty({ type: String, nullable: true }) releaseReason: string | null;
}
export class AdminBookingDto extends BookingDto {
  @ApiProperty() customerId: string; @ApiProperty() tariffVersionId: string; @ApiProperty() cancellationPolicyVersionId: string; @ApiProperty({ type: String, nullable: true }) reschedulingPolicyVersionId: string | null;
  @ApiProperty({ type: [AdminBookingHistoryDto] }) history: AdminBookingHistoryDto[];
  @ApiProperty({ type: [AdminBookingReservationDto] }) reservations: AdminBookingReservationDto[];
  @ApiProperty({ type: String, nullable: true, description: 'Promotion use recorded for this booking.', enum: ['reserved', 'redeemed', 'released'] }) promotionStatus: string | null;
}
export class AdminBookingSummaryDto {
  @ApiProperty() id: string; @ApiProperty() bookingNumber: string; @ApiProperty() status: string; @ApiProperty() paymentStatus: string; @ApiProperty() customerId: string;
  @ApiProperty() vehicleCategoryId: string; @ApiProperty() serviceAreaId: string; @ApiProperty() pickupAt: string; @ApiProperty({ ...MINOR, description: 'Paise.' }) totalMinor: number; @ApiProperty() createdAt: string;
}
export class CancellationPreviewDto {
  @ApiProperty() bookingId: string; @ApiProperty() cancellable: boolean; @ApiProperty({ type: String, nullable: true, description: 'Why not, when cancellable is false.' }) reason: string | null;
  @ApiProperty() hoursBeforePickup: number; @ApiProperty(MINOR) paidMinor: number; @ApiProperty(MINOR) chargeMinor: number; @ApiProperty(MINOR) refundableMinor: number;
  @ApiProperty({ enum: ['full', 'partial', 'none'] }) refundEligibility: string;
  @ApiProperty({ description: 'Always true: this is an estimate from the frozen policy. No refund is executed by this phase.' }) estimate: boolean;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { page } from './dispatch-dto-support';
import { QUEUE_SORTS, QUEUE_VIEWS } from './dispatch-queue.service';

const bool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

// ---------------- requests
export class DispatchQueueQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: QUEUE_VIEWS, default: 'awaiting', description: 'awaiting: confirmed, no live assignment. upcoming: confirmed, pickup in the future. assigned: has a live assignment. reassignment: the last assignment was rejected, expired or withdrawn. rejected: rejected or expired. exceptions: escalated, open payment case, pending booking change or a live assignment that is no longer eligible.' })
  @IsOptional() @IsIn(QUEUE_VIEWS as unknown as string[]) view?: (typeof QUEUE_VIEWS)[number];
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vehicleCategoryId?: string;
  @ApiPropertyOptional({ description: 'Pickup at or after this instant (ISO 8601).' }) @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional({ description: 'Pickup before this instant (ISO 8601).' }) @IsOptional() @IsISO8601() to?: string;
  @ApiPropertyOptional({ description: 'Booking number prefix.' }) @IsOptional() @IsString() @MaxLength(40) q?: string;
  @ApiPropertyOptional({ enum: QUEUE_SORTS, default: 'pickup_asc' }) @IsOptional() @IsIn(QUEUE_SORTS as unknown as string[]) sort?: (typeof QUEUE_SORTS)[number];
}
export class CandidatesQuery {
  @ApiPropertyOptional({ enum: ['standing', 'any'], default: 'standing', description: 'standing: only pairs the operator registered as standing driver-vehicle assignments. any: also pairs of an approved driver and an active vehicle of the SAME owner.' })
  @IsOptional() @IsIn(['standing', 'any']) pairing?: 'standing' | 'any';
  @ApiPropertyOptional({ default: false, description: 'Also return the pairs that were rejected, each with its rejection codes.' }) @IsOptional() @Transform(bool) @IsBoolean() includeRejected?: boolean;
  @ApiPropertyOptional({ default: 25, description: '1-100.' }) @IsOptional() @Transform(({ value }) => Number(value)) limit?: number;
}
export class CreateAssignmentDto {
  @ApiProperty() @IsUUID() driverId: string;
  @ApiProperty() @IsUUID() vehicleId: string;
  @ApiPropertyOptional({ description: 'Why this pair (kept in the history).' }) @IsOptional() @IsString() @MaxLength(500) note?: string;
}
export class ReassignDto {
  @ApiProperty() @IsUUID() driverId: string;
  @ApiProperty() @IsUUID() vehicleId: string;
  @ApiProperty({ description: 'Required. Kept in the history and the audit log.' }) @IsString() @Length(3, 500) reason: string;
}
export class WithdrawDto { @ApiProperty({ description: 'Required.' }) @IsString() @Length(3, 500) reason: string }
export class EscalateDto { @ApiProperty() @IsString() @Length(3, 500) reason: string }
export class RejectAssignmentDto { @ApiProperty({ description: 'Required (3-500 characters).' }) @IsString() @Length(3, 500) reason: string }
export class DriverAssignmentsQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ['offers', 'upcoming', 'history'], default: 'upcoming' }) @IsOptional() @IsIn(['offers', 'upcoming', 'history']) scope?: 'offers' | 'upcoming' | 'history';
}

// ---------------- responses
export class ReadinessDto {
  @ApiProperty() dispatchable: boolean;
  @ApiProperty({ type: [String], description: 'Why the booking cannot be assigned. Stable codes: BOOKING_NOT_CONFIRMED, BOOKING_CLOSED, ADVANCE_NOT_SATISFIED, BALANCE_OUTSTANDING (only when configured), INVENTORY_RESERVATION_MISSING, BOOKING_CHANGE_PENDING, SCHEDULE_PASSED, PICKUP_DETAILS_MISSING, PASSENGERS_EXCEED_CATEGORY_CAPACITY, CATEGORY_COMPLIANCE_PENDING, TRIP_IN_PROGRESS.' }) blockers: string[];
  @ApiProperty({ type: [String], description: 'Not blocking: BALANCE_OUTSTANDING, DESTINATION_MISSING, PAYMENT_CASE_OPEN.' }) warnings: string[];
}
export class QueueAssignmentDto {
  @ApiProperty() id: string; @ApiProperty() status: string; @ApiProperty() driverId: string; @ApiProperty() vehicleId: string;
  @ApiPropertyOptional({ nullable: true }) respondBy: string | null;
  @ApiProperty({ type: [String], description: 'Reasons the live pair is no longer eligible (empty when fine).' }) eligibilityBlockers: string[];
}
export class QueueItemDto {
  @ApiProperty() bookingId: string; @ApiProperty() bookingNumber: string; @ApiProperty() bookingStatus: string; @ApiProperty() paymentStatus: string; @ApiProperty() passengerCount: number;
  @ApiProperty() pickupAt: string; @ApiProperty() endAt: string; @ApiProperty() serviceAreaId: string; @ApiProperty() vehicleCategoryId: string; @ApiProperty() vehicleCategoryCode: string;
  @ApiPropertyOptional({ type: QueueAssignmentDto, nullable: true }) assignment: QueueAssignmentDto | null;
  @ApiPropertyOptional({ nullable: true }) lastAssignmentOutcome: string | null; @ApiPropertyOptional({ nullable: true }) tripStatus: string | null;
  @ApiPropertyOptional({ nullable: true }) dispatchRequest: { status: string; priority: number; dueBy: string | null } | null;
  @ApiProperty({ type: ReadinessDto }) readiness: ReadinessDto;
}
export const QueuePage = page(QueueItemDto, 'DispatchQueuePage');
export class CandidateDto {
  @ApiProperty() driverId: string; @ApiProperty() driverName: string; @ApiProperty() vehicleId: string; @ApiProperty() registrationNumber: string;
  @ApiPropertyOptional({ nullable: true }) vehicleModel: string | null; @ApiProperty() seatingCapacity: number; @ApiProperty() standingAssignment: boolean; @ApiProperty() sameServiceArea: boolean; @ApiProperty() eligible: boolean;
  @ApiProperty({ type: [String], description: 'Why the pair cannot be assigned. Includes the shared codes (DRIVER_NOT_APPROVED, LICENCE_EXPIRED, DOCUMENTS_NONCOMPLIANT, VEHICLE_NOT_ACTIVE, CATEGORY_COMPLIANCE_PENDING, LICENCE_CLASS_INCOMPATIBLE, PARTNER_MISMATCH ...) and DRIVER_ALREADY_COMMITTED, VEHICLE_ALREADY_COMMITTED, DRIVER_BLOCKED, VEHICLE_BLOCKED, OUTSIDE_DECLARED_AVAILABILITY, SEATING_BELOW_PASSENGERS.' }) rejectionCodes: string[];
  @ApiProperty({ type: [String], description: 'Informational only: DRIVER_OFFLINE_NOW, AVAILABILITY_NOT_DECLARED, MULTI_DAY_AVAILABILITY_NOT_CHECKED.' }) flags: string[];
}
export class CandidatesDto {
  @ApiProperty() bookingId: string; @ApiProperty({ type: ReadinessDto }) booking: ReadinessDto; @ApiProperty() pairing: string;
  @ApiProperty({ type: [CandidateDto] }) eligible: CandidateDto[]; @ApiProperty({ type: [CandidateDto] }) rejected: CandidateDto[];
}
export class AssignmentHistoryDto { @ApiPropertyOptional({ nullable: true }) from: string | null; @ApiProperty() to: string; @ApiProperty() actor: string; @ApiPropertyOptional({ nullable: true }) reason?: string | null; @ApiProperty() at: string }
export class AdminAssignmentDto {
  @ApiProperty() id: string; @ApiProperty() bookingId: string; @ApiProperty() bookingNumber: string;
  @ApiProperty({ enum: ['offered', 'accepted', 'rejected', 'expired', 'withdrawn', 'completed', 'replaced'] }) status: string;
  @ApiProperty() driverId: string; @ApiProperty() driverName: string; @ApiProperty() vehicleId: string; @ApiProperty() registrationNumber: string; @ApiPropertyOptional({ nullable: true }) vehicleModel: string | null;
  @ApiProperty() assignedAt: string; @ApiProperty() startsAt: string; @ApiProperty() endsAt: string;
  @ApiPropertyOptional({ nullable: true, description: 'Null when no acceptance window is configured: the offer does not expire by itself.' }) respondBy: string | null;
  @ApiPropertyOptional({ nullable: true }) respondedAt: string | null; @ApiPropertyOptional({ nullable: true }) rejectionReason: string | null; @ApiPropertyOptional({ nullable: true }) reassignmentReason: string | null;
  @ApiPropertyOptional({ nullable: true }) replacedByAssignmentId: string | null; @ApiPropertyOptional({ nullable: true }) tripId: string | null; @ApiPropertyOptional({ nullable: true }) tripStatus: string | null;
  @ApiProperty({ type: [AssignmentHistoryDto] }) history: AssignmentHistoryDto[];
}
export class DriverStopDto { @ApiProperty() sequence: number; @ApiProperty({ enum: ['pickup', 'stop', 'drop', 'return_pickup'] }) type: string; @ApiPropertyOptional({ nullable: true }) address: string | null; @ApiPropertyOptional({ nullable: true }) plannedAt: string | null }
export class DriverVehicleDto { @ApiProperty() id: string; @ApiProperty() registrationNumber: string; @ApiPropertyOptional({ nullable: true }) model: string | null; @ApiPropertyOptional({ nullable: true }) color: string | null }
export class DriverAssignmentDto {
  @ApiProperty() id: string; @ApiProperty() status: string; @ApiProperty() bookingNumber: string; @ApiPropertyOptional({ nullable: true }) respondBy: string | null; @ApiPropertyOptional({ nullable: true }) respondedAt: string | null; @ApiProperty() assignedAt: string;
  @ApiProperty() pickupAt: string; @ApiProperty() endAt: string; @ApiProperty() passengerCount: number; @ApiProperty() largeLuggageCount: number; @ApiProperty() smallLuggageCount: number; @ApiPropertyOptional({ nullable: true }) specialInstructions: string | null;
  @ApiProperty({ type: DriverVehicleDto }) vehicle: DriverVehicleDto; @ApiProperty({ type: [DriverStopDto] }) stops: DriverStopDto[];
  @ApiPropertyOptional({ nullable: true }) tripId: string | null; @ApiPropertyOptional({ nullable: true }) tripStatus: string | null; @ApiPropertyOptional({ nullable: true }) rejectionReason: string | null;
  @ApiPropertyOptional({ type: [AssignmentHistoryDto], description: 'Only on the detail endpoint.' }) history?: AssignmentHistoryDto[];
}
export const DriverAssignmentPage = page(DriverAssignmentDto, 'DriverAssignmentPage');

export class DispatchStopDto { @ApiProperty() sequence: number; @ApiProperty({ enum: ['pickup', 'stop', 'drop', 'return_pickup'] }) type: string; @ApiPropertyOptional({ nullable: true }) address: string | null; @ApiPropertyOptional({ nullable: true }) plannedAt: string | null; @ApiPropertyOptional({ nullable: true }) placeId: string | null }
export class DispatchBookingDto {
  @ApiProperty() id: string; @ApiProperty() bookingNumber: string; @ApiProperty() status: string; @ApiProperty() paymentStatus: string; @ApiProperty() passengerCount: number;
  @ApiProperty() largeLuggageCount: number; @ApiProperty() smallLuggageCount: number; @ApiProperty() pickupAt: string; @ApiProperty() endAt: string; @ApiPropertyOptional({ nullable: true }) specialInstructions: string | null;
  @ApiProperty() serviceAreaId: string; @ApiProperty() vehicleCategoryId: string; @ApiProperty() vehicleCategoryCode: string; @ApiProperty() vehicleCategoryName: string;
}
export class DispatchBookingViewDto {
  @ApiProperty({ type: DispatchBookingDto }) booking: DispatchBookingDto;
  @ApiProperty({ type: [DispatchStopDto] }) stops: DispatchStopDto[];
  @ApiProperty({ type: ReadinessDto, description: 'Plus `indicators`: payment, reservation and category facts behind the verdict.' }) readiness: ReadinessDto;
  @ApiProperty({ description: 'Dispatch requests with their attempts (who was offered what, and the outcome).' }) dispatchRequests: Array<Record<string, unknown>>;
  @ApiProperty({ type: [AdminAssignmentDto], description: 'Every assignment of the booking, oldest first (history is never deleted).' }) assignments: AdminAssignmentDto[];
  @ApiPropertyOptional({ nullable: true }) trip: { id: string; status: string; arrivedAt: string | null; startedAt: string | null; endedAt: string | null } | null;
}
export class EscalationResultDto { @ApiProperty() bookingId: string; @ApiProperty({ enum: ['escalated'] }) status: string }

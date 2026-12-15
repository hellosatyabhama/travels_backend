import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { page } from '../dispatch/dispatch-dto-support';

const TRIP_STATUSES = ['scheduled', 'driver_assigned', 'driver_accepted', 'driver_en_route', 'driver_arrived', 'in_progress', 'completed', 'cancelled', 'interrupted', 'no_show'];

export class StartTripDto {
  @ApiProperty({ example: '000000', description: 'The 6-digit pickup code the customer shows. Never logged.' }) @Matches(/^\d{6}$/, { message: 'code must be 6 digits' }) code: string;
  @ApiPropertyOptional({ description: 'Opening odometer, km (evidence only). 0-9,999,999.' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999) odometerStartKm?: number;
}
export class CompleteTripDto {
  @ApiPropertyOptional({ description: 'Closing odometer, km (evidence only). Must not be below the opening reading.' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999) odometerEndKm?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) remarks?: string;
  @ApiPropertyOptional({ description: 'Something that went wrong on the trip. Recorded as operational evidence; it never changes the fare.' }) @IsOptional() @IsString() @MaxLength(1000) exceptionNote?: string;
}
export class TripReasonDto { @ApiProperty({ description: 'Required (3-500 characters). Kept in the audit log.' }) @IsString() @Length(3, 500) reason: string }
export class AdminTripsQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: TRIP_STATUSES }) @IsOptional() @IsIn(TRIP_STATUSES) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
}

export class PickupCodeStateDto {
  @ApiProperty({ description: 'A code is currently active.' }) active: boolean;
  @ApiPropertyOptional({ nullable: true }) expiresAt: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Driver view: attempts left before the code locks.' }) attemptsLeft?: number | null;
}
export class TripStopDto { @ApiProperty() sequence: number; @ApiProperty() type: string; @ApiPropertyOptional({ nullable: true }) address: string | null; @ApiPropertyOptional({ nullable: true }) plannedAt: string | null }
export class TripDto {
  @ApiProperty() id: string; @ApiProperty() bookingId: string; @ApiPropertyOptional({ nullable: true }) bookingNumber: string | null;
  @ApiProperty({ enum: TRIP_STATUSES, description: 'The server owns this. Clients request actions, never statuses.' }) status: string;
  @ApiProperty() scheduledStartAt: string; @ApiProperty() scheduledEndAt: string;
  @ApiPropertyOptional({ nullable: true }) arrivedAt: string | null; @ApiPropertyOptional({ nullable: true }) startedAt: string | null; @ApiPropertyOptional({ nullable: true }) endedAt: string | null;
}
export class DriverTripDto extends TripDto {
  @ApiPropertyOptional({ nullable: true }) specialInstructions: string | null;
  @ApiPropertyOptional({ nullable: true }) odometerStartKm: number | null; @ApiPropertyOptional({ nullable: true }) odometerEndKm: number | null; @ApiPropertyOptional({ nullable: true }) actualDistanceKm: number | null;
  @ApiPropertyOptional({ nullable: true }) actualDurationMinutes: number | null; @ApiProperty() waitingMinutes: number;
  @ApiProperty({ type: PickupCodeStateDto, description: 'State only. The code itself is shown to the customer, never to the driver.' }) pickupCode: PickupCodeStateDto;
  @ApiProperty({ type: [TripStopDto] }) stops: TripStopDto[];
}
export const TripPage = page(TripDto, 'TripPage');
export class CustomerTripDto extends TripDto {
  @ApiPropertyOptional({ nullable: true, description: 'Visible once the driver has accepted. First name only.' }) driver: { firstName: string } | null;
  @ApiPropertyOptional({ nullable: true }) vehicle: { registrationNumber: string; model: string | null; color: string | null } | null;
  @ApiProperty() pickupCodeAvailable: boolean;
}
export class PickupCodeDto {
  @ApiProperty({ example: '000000', description: 'Show this to the driver at pickup. Single use.' }) code: string;
  @ApiProperty() expiresAt: string;
}
export class AdminTripDto extends TripDto {
  @ApiPropertyOptional({ nullable: true }) assignment: { id: string; status: string; driverId: string; driverName: string; vehicleId: string; registrationNumber: string } | null;
  @ApiPropertyOptional({ nullable: true }) odometerStartKm: number | null; @ApiPropertyOptional({ nullable: true }) odometerEndKm: number | null; @ApiPropertyOptional({ nullable: true }) actualDistanceKm: number | null;
  @ApiPropertyOptional({ nullable: true }) actualDurationMinutes: number | null; @ApiProperty() waitingMinutes: number; @ApiPropertyOptional({ nullable: true }) cancelReason: string | null;
  @ApiProperty({ description: 'Metadata only: active, expiresAt, attempts, verifiedAt. Never the code or its verifier.' }) pickupCode: { active: boolean; expiresAt: string | null; attempts: number; verifiedAt: string | null };
  @ApiProperty({ description: 'Status history.' }) history: Array<{ from: string | null; to: string; actor: string; reason: string | null; at: string }>;
  @ApiProperty({ description: 'Event ledger (types and outcomes).' }) events: Array<{ type: string; outcome: string; at: string }>;
  @ApiPropertyOptional({ nullable: true, description: 'Operational completion evidence. extraChargesMinor is always 0 in Phase 15.' }) completion: { completedAt: string; distanceKm: number; durationMinutes: number; fareMinor: string; extraChargesMinor: string } | null;
}
export const AdminTripPage = page(AdminTripDto, 'AdminTripPage');

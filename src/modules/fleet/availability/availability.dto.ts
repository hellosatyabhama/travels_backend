import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { CleanText } from '../../customers/dto/transforms';

export const MANAGED_BLOCK_KINDS = ['operator_block', 'leave', 'temporary_unavailability'] as const;
export const MAINTENANCE_TYPES = ['routine_service', 'repair', 'accident_repair', 'inspection', 'tyre', 'other'] as const;

export class CreateAvailabilityBlockDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Exactly one of vehicleId / driverId.' }) @IsOptional() @IsUUID() vehicleId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() driverId?: string;
  @ApiProperty({ enum: MANAGED_BLOCK_KINDS, description: 'operator_block: vehicle or driver. leave and temporary_unavailability: driver only. Maintenance windows are created through maintenance records.' }) @IsIn(MANAGED_BLOCK_KINDS) kind: (typeof MANAGED_BLOCK_KINDS)[number];
  @ApiProperty({ format: 'date-time' }) @Type(() => Date) @IsDate() startsAt: Date;
  @ApiProperty({ format: 'date-time', description: 'Must be after startsAt and in the future; the window is at most 366 days.' }) @Type(() => Date) @IsDate() endsAt: Date;
  @ApiProperty({ minLength: 5, maxLength: 500, description: 'Why the resource is unavailable (staff only; never shown to customers).' }) @CleanText() @IsString() @MinLength(5) @MaxLength(500) reason: string;
}

export class AvailabilityBlockDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ nullable: true, format: 'uuid' }) vehicleId: string | null;
  @ApiProperty({ nullable: true, format: 'uuid' }) driverId: string | null;
  @ApiProperty({ enum: ['hold', 'booked', 'buffer', 'maintenance', 'operator_block', 'leave', 'temporary_unavailability'] }) kind: string;
  @ApiProperty({ enum: ['active', 'released', 'expired'] }) status: string;
  @ApiProperty() startsAt: string;
  @ApiProperty() endsAt: string;
  @ApiProperty({ nullable: true }) reason: string | null;
  @ApiProperty({ nullable: true, format: 'uuid' }) maintenanceRecordId: string | null;
}

export class CalendarQueryDto {
  @ApiProperty({ format: 'date-time', example: '2027-03-01T00:00:00+05:30' }) @Type(() => Date) @IsDate() from: Date;
  @ApiProperty({ format: 'date-time', example: '2027-03-31T23:59:59+05:30', description: 'After `from`; the range is at most 62 days.' }) @Type(() => Date) @IsDate() to: Date;
}

export class CalendarItemDto {
  @ApiProperty({ enum: ['block', 'booking_assignment', 'standing_assignment'] }) source: string;
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'leave', description: 'Block kind, or the assignment status.' }) kind: string;
  @ApiProperty() status: string;
  @ApiProperty() startsAt: string;
  @ApiProperty({ nullable: true, description: 'null for an open-ended standing assignment.' }) endsAt: string | null;
  @ApiProperty({ nullable: true, format: 'uuid', description: 'The other side of the pairing (vehicle for a driver calendar, driver for a vehicle calendar).' }) counterpartId: string | null;
  @ApiProperty({ nullable: true, format: 'uuid' }) bookingId: string | null;
  @ApiProperty({ nullable: true }) reason: string | null;
}

export class CalendarDto {
  @ApiProperty({ enum: ['vehicle', 'driver'] }) resource: string;
  @ApiProperty({ format: 'uuid' }) resourceId: string;
  @ApiProperty() from: string;
  @ApiProperty() to: string;
  @ApiProperty({ type: [CalendarItemDto] }) items: CalendarItemDto[];
  @ApiProperty({ description: 'True when more than 500 items matched and the list was cut.' }) truncated: boolean;
}

export class ScheduleMaintenanceDto {
  @ApiProperty({ enum: MAINTENANCE_TYPES }) @IsIn(MAINTENANCE_TYPES) maintenanceType: (typeof MAINTENANCE_TYPES)[number];
  @ApiProperty({ format: 'date-time' }) @Type(() => Date) @IsDate() scheduledStart: Date;
  @ApiProperty({ format: 'date-time', description: 'After scheduledStart; at most 366 days.' }) @Type(() => Date) @IsDate() scheduledEnd: Date;
  @ApiPropertyOptional({ maxLength: 1000 }) @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
}

export class UpdateMaintenanceDto {
  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @Type(() => Date) @IsDate() scheduledStart?: Date;
  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @Type(() => Date) @IsDate() scheduledEnd?: Date;
  @ApiPropertyOptional({ maxLength: 1000 }) @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional({ enum: MAINTENANCE_TYPES }) @IsOptional() @IsIn(MAINTENANCE_TYPES) maintenanceType?: (typeof MAINTENANCE_TYPES)[number];
}

export class CompleteMaintenanceDto {
  @ApiPropertyOptional({ example: 45210.5, description: 'Odometer reading in kilometres.' }) @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(9_999_999) odometerKm?: number;
  @ApiPropertyOptional({ example: 250000, description: 'Cost in minor units (paise). Internal bookkeeping only.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000_000) costMinor?: number;
}

export class CancelMaintenanceDto {
  @ApiProperty({ minLength: 5, maxLength: 500 }) @CleanText() @IsString() @MinLength(5) @MaxLength(500) reason: string;
}

export class MaintenanceRecordDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) vehicleId: string;
  @ApiProperty({ enum: MAINTENANCE_TYPES }) maintenanceType: string;
  @ApiProperty({ enum: ['scheduled', 'in_progress', 'completed', 'cancelled'] }) status: string;
  @ApiProperty() scheduledStart: string;
  @ApiProperty() scheduledEnd: string;
  @ApiProperty({ nullable: true }) completedAt: string | null;
  @ApiProperty({ nullable: true }) odometerKm: number | null;
  @ApiProperty({ type: Number, nullable: true }) costMinor: number | null;
  @ApiProperty({ nullable: true }) description: string | null;
}

export class MaintenanceListDto {
  @ApiProperty({ type: [MaintenanceRecordDto] }) items: MaintenanceRecordDto[];
}

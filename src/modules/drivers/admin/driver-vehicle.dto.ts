import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { CleanText } from '../../customers/dto/transforms';

export const VEHICLE_CLASSES = ['hatchback', 'sedan', 'suv', 'mpv', 'van', 'tempo_traveller', 'mini_bus', 'motorcycle', 'scooter', 'other'] as const;

export class AssignVehicleDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() vehicleId: string;
  @ApiPropertyOptional({ format: 'date-time', description: 'Defaults to now. A standing assignment is open ended until it is ended.' }) @IsOptional() @Type(() => Date) @IsDate() startsAt?: Date;
}

export class DriverVehicleAssignmentDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) driverId: string;
  @ApiProperty({ format: 'uuid' }) vehicleId: string;
  @ApiProperty({ nullable: true, description: 'Registration number of the vehicle.' }) registrationNumber: string | null;
  @ApiProperty({ enum: ['active', 'ended'] }) status: string;
  @ApiProperty() startsAt: string;
  @ApiProperty({ nullable: true }) endsAt: string | null;
}

export class DriverVehicleAssignmentListDto {
  @ApiProperty({ type: [DriverVehicleAssignmentDto] }) items: DriverVehicleAssignmentDto[];
}

export class CreateLicenceRuleDto {
  @ApiProperty({ example: 'LMV', description: 'Licence class exactly as drivers record it; stored trimmed and upper case. No official mapping is built in: every rule is configured and approved by the business.' })
  @CleanText() @IsString() @MinLength(1) @MaxLength(30) licenceClass: string;
  @ApiProperty({ enum: VEHICLE_CLASSES }) @IsIn(VEHICLE_CLASSES) vehicleClass: (typeof VEHICLE_CLASSES)[number];
  @ApiPropertyOptional({ example: '2027-01-01', description: 'Defaults to today.' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) effectiveFrom?: string;
  @ApiPropertyOptional({ example: '2030-12-31', description: 'Inclusive. Open ended when omitted.' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) effectiveUntil?: string;
  @ApiPropertyOptional({ maxLength: 300, description: 'Where the rule comes from (internal approval reference).' }) @IsOptional() @CleanText() @IsString() @MaxLength(300) sourceReference?: string;
}

export class RetireLicenceRuleDto {
  @ApiProperty({ minLength: 5, maxLength: 500 }) @CleanText() @IsString() @MinLength(5) @MaxLength(500) reason: string;
}

export class LicenceRuleDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() licenceClass: string;
  @ApiProperty({ enum: VEHICLE_CLASSES }) vehicleClass: string;
  @ApiProperty({ enum: ['draft', 'active', 'retired'] }) status: string;
  @ApiProperty({ example: '2027-01-01' }) effectiveFrom: string;
  @ApiProperty({ nullable: true }) effectiveUntil: string | null;
  @ApiProperty({ nullable: true }) sourceReference: string | null;
  @ApiProperty({ nullable: true, format: 'uuid' }) approvedBy: string | null;
}

export class LicenceRuleListDto {
  @ApiProperty({ type: [LicenceRuleDto] }) items: LicenceRuleDto[];
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsISO8601, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { ToBool } from '../../customers/dto/transforms';
import { AdminListQuery } from '../../commercial/common';

export class UpsertPoolDto {
  @ApiProperty() @IsUUID() serviceAreaId: string;
  @ApiProperty() @IsUUID() vehicleCategoryId: string;
  @ApiProperty({ minimum: 0, maximum: 10000, description: 'How many vehicles of this category may be promised at the same time in this area. Set by the operator: it is never derived or defaulted.' }) @Type(() => Number) @IsInt() @Min(0) @Max(10000) sellableUnits: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}
export class PoolQuery extends AdminListQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vehicleCategoryId?: string;
  @ApiPropertyOptional() @IsOptional() @ToBool() @IsBoolean() isActive?: boolean;
}
export class AvailabilityQuery {
  @ApiProperty() @IsUUID() serviceAreaId: string;
  @ApiProperty() @IsUUID() vehicleCategoryId: string;
  @ApiProperty({ description: 'Start of the interval (inclusive), ISO-8601 with an offset.' }) @IsISO8601({ strict: true }) from: string;
  @ApiProperty({ description: 'End of the interval (exclusive). Back-to-back intervals do not overlap.' }) @IsISO8601({ strict: true }) to: string;
}

export class PoolDto {
  @ApiProperty() id: string; @ApiProperty() serviceAreaId: string; @ApiProperty() vehicleCategoryId: string;
  @ApiProperty() sellableUnits: number; @ApiProperty() isActive: boolean;
}
export class AvailabilityDto {
  @ApiProperty() poolConfigured: boolean;
  @ApiProperty({ description: 'The operator-set ceiling of promised vehicles (0 when no pool exists).' }) configuredUnits: number;
  @ApiProperty({ description: 'Vehicles of this category in this area that pass the fleet assignment eligibility and have no blocking availability window.' }) eligibleVehicles: number;
  @ApiProperty({ description: 'Most units promised at once anywhere inside the interval (active holds that have not lapsed + confirmed reservations).' }) peakUnits: number;
  @ApiProperty({ description: 'max(0, min(configuredUnits, eligibleVehicles) - peakUnits). A request for one unit succeeds only when this is at least 1.' }) reservableUnits: number;
}
export class ExpireHoldsResultDto {
  @ApiProperty() holdsExpired: number; @ApiProperty() bookingsExpired: number; @ApiProperty() changeRequestsExpired: number; @ApiProperty() promotionsReleased: number; @ApiProperty() errors: number;
  @ApiProperty({ required: false, enum: ['locked', 'stopping'] }) skipped?: string;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AdminListQuery } from '../common';
import { CleanText, ToBool } from '../../customers/dto/transforms';

const upper = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));
const CODE = /^[A-Z0-9_]{2,40}$/;

export const TRIP_TYPES = ['one_way', 'round_trip', 'hourly_rental', 'multi_day', 'airport_transfer'] as const;
export const BILLING_BASES = ['distance', 'hourly', 'package', 'multi_day'] as const;
export const PLACE_TYPES = ['airport', 'railway_station', 'bus_station', 'hotel', 'landmark', 'address', 'other'] as const;

/* ---------------------------------------------------------------- service types */
export class CreateServiceTypeDto {
  @ApiProperty({ example: 'AIRPORT_TRANSFER', description: 'Immutable. A-Z, 0-9 and _.' }) @upper() @IsString() @Matches(CODE) code: string;
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(100) name: string;
  @ApiProperty({ enum: TRIP_TYPES }) @IsIn(TRIP_TYPES) tripType: (typeof TRIP_TYPES)[number];
  @ApiProperty({ enum: BILLING_BASES, description: 'How the fare is built. Immutable: tariffs depend on it.' }) @IsIn(BILLING_BASES) billingBasis: (typeof BILLING_BASES)[number];
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() requiresReturn?: boolean;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) displayOrder?: number;
}
export class UpdateServiceTypeDto {
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) displayOrder?: number;
}
export class ServiceTypeQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['active', 'inactive'] }) @IsOptional() @IsIn(['active', 'inactive']) status?: 'active' | 'inactive';
  @ApiPropertyOptional({ enum: ['displayOrder', 'name', 'code'] }) @IsOptional() @IsIn(['displayOrder', 'name', 'code']) sortBy?: 'displayOrder' | 'name' | 'code';
}
export class ServiceTypeDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string;
  @ApiProperty({ enum: TRIP_TYPES }) tripType: string; @ApiProperty({ enum: BILLING_BASES }) billingBasis: string;
  @ApiProperty() requiresReturn: boolean; @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty() displayOrder: number; @ApiProperty({ enum: ['active', 'inactive'] }) status: string;
}

/* ---------------------------------------------------------------- states and cities */
export class CreateStateDto {
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(100) name: string;
  @ApiPropertyOptional({ example: 'KA' }) @IsOptional() @upper() @IsString() @Matches(/^[A-Z0-9]{2,10}$/) code?: string;
  @ApiPropertyOptional({ example: '29', description: 'Two-digit GST state code.' }) @IsOptional() @IsString() @Matches(/^[0-9]{2}$/) gstStateCode?: string;
}
export class CreateCityDto {
  @ApiProperty() @IsUUID() stateId: string;
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(100) name: string;
  @ApiPropertyOptional({ minimum: -90, maximum: 90 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @ApiPropertyOptional({ minimum: -180, maximum: 180 }) @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude?: number;
}
export class SetActiveDto { @ApiProperty() @IsBoolean() isActive: boolean; }
export class StateQuery extends AdminListQuery {}
export class CityQuery extends AdminListQuery { @ApiPropertyOptional() @IsOptional() @IsUUID() stateId?: string; }

/* ---------------------------------------------------------------- service areas */
export class GeoJsonDto {
  @ApiProperty({ enum: ['Polygon', 'MultiPolygon'] }) @IsIn(['Polygon', 'MultiPolygon']) type: 'Polygon' | 'MultiPolygon';
  @ApiProperty({ type: 'array', items: { type: 'array' }, example: [[[77.5, 12.9], [77.6, 12.9], [77.6, 13.0], [77.5, 12.9]]], description: 'GeoJSON coordinates (nested arrays of numbers: rings of [longitude, latitude] positions for a Polygon, one more level for a MultiPolygon), WGS 84. Rings must be closed and valid; self-intersections are rejected.' })
  @IsNotEmpty() coordinates: unknown;
}
export class CreateServiceAreaDto {
  @ApiProperty() @IsUUID() cityId: string;
  @ApiProperty({ example: 'BLR_CORE' }) @upper() @IsString() @Matches(CODE) code: string;
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty({ type: GeoJsonDto }) @IsObject() boundary: GeoJsonDto;
  @ApiPropertyOptional({ default: 0, description: 'Minimum minutes between now and pickup.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10080) minLeadTimeMinutes?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1440) preBufferMinutes?: number;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1440) postBufferMinutes?: number;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() bookNowEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveFrom?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601() effectiveUntil?: string | null;
}
export class UpdateServiceAreaDto {
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiPropertyOptional({ type: GeoJsonDto, description: 'Only while the area is not active.' }) @IsOptional() @IsObject() boundary?: GeoJsonDto;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10080) minLeadTimeMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1440) preBufferMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1440) postBufferMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() bookNowEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveFrom?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601() effectiveUntil?: string | null;
}
export class ServiceAreaQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['draft', 'active', 'inactive'] }) @IsOptional() @IsIn(['draft', 'active', 'inactive']) status?: 'draft' | 'active' | 'inactive';
  @ApiPropertyOptional() @IsOptional() @IsUUID() cityId?: string;
  @ApiPropertyOptional({ enum: ['name', 'code', 'createdAt'] }) @IsOptional() @IsIn(['name', 'code', 'createdAt']) sortBy?: 'name' | 'code' | 'createdAt';
}
export class ServiceAreaDto {
  @ApiProperty() id: string; @ApiProperty() cityId: string; @ApiProperty() code: string; @ApiProperty() name: string;
  @ApiProperty({ enum: ['draft', 'active', 'inactive'] }) status: string;
  @ApiProperty() minLeadTimeMinutes: number; @ApiProperty() preBufferMinutes: number; @ApiProperty() postBufferMinutes: number; @ApiProperty() bookNowEnabled: boolean;
  @ApiProperty() effectiveFrom: string; @ApiProperty({ type: String, nullable: true }) effectiveUntil: string | null;
  @ApiPropertyOptional({ type: GeoJsonDto, description: 'Detail responses only.' }) boundary?: unknown;
}

/* ---------------------------------------------------------------- places */
export class CreatePlaceDto {
  @ApiProperty({ enum: PLACE_TYPES }) @IsIn(PLACE_TYPES) placeType: (typeof PLACE_TYPES)[number];
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(200) name: string;
  @ApiPropertyOptional({ description: 'Unique within the place type (airport code, station code...).' }) @IsOptional() @upper() @IsString() @Matches(/^[A-Z0-9_-]{2,40}$/) code?: string;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() cityId?: string;
  @ApiProperty({ minimum: -90, maximum: 90 }) @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude: number;
  @ApiProperty({ minimum: -180, maximum: 180 }) @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude: number;
}
export class UpdatePlaceDto {
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() cityId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class PlaceQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: PLACE_TYPES }) @IsOptional() @IsIn(PLACE_TYPES) placeType?: (typeof PLACE_TYPES)[number];
  @ApiPropertyOptional() @IsOptional() @IsUUID() cityId?: string;
  @ApiPropertyOptional() @IsOptional() @ToBool() @IsBoolean() isActive?: boolean;
}
export class PlaceDto {
  @ApiProperty() id: string; @ApiProperty({ enum: PLACE_TYPES }) placeType: string; @ApiProperty() name: string; @ApiProperty({ type: String, nullable: true }) code: string | null;
  @ApiProperty({ type: String, nullable: true }) address: string | null; @ApiProperty({ type: String, nullable: true }) cityId: string | null; @ApiProperty() latitude: number; @ApiProperty() longitude: number;
  @ApiProperty() isActive: boolean;
}

/* ---------------------------------------------------------------- routes */
export class CreateRouteDto {
  @ApiProperty() @IsUUID() originPlaceId: string;
  @ApiProperty() @IsUUID() destinationPlaceId: string;
  @ApiPropertyOptional({ description: 'Omit for a route usable by any service type.' }) @IsOptional() @IsUUID() serviceTypeId?: string;
  @ApiProperty({ example: 350.5, description: 'Configured road distance in km (0.01 - 5000, two decimals). The only distance ever billed.' }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(5000) distanceKm: number;
  @ApiProperty({ example: 420, description: 'Estimated travel minutes.' }) @Type(() => Number) @IsInt() @Min(1) @Max(20160) durationMinutes: number;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveFrom?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601() effectiveUntil?: string | null;
}
export class UpdateRouteDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(5000) distanceKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20160) durationMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveFrom?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601() effectiveUntil?: string | null;
}
export class RouteQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['draft', 'active', 'inactive'] }) @IsOptional() @IsIn(['draft', 'active', 'inactive']) status?: 'draft' | 'active' | 'inactive';
  @ApiPropertyOptional() @IsOptional() @IsUUID() originPlaceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() destinationPlaceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceTypeId?: string;
}
export class RouteDto {
  @ApiProperty() id: string; @ApiProperty() originPlaceId: string; @ApiProperty() originName: string; @ApiProperty() destinationPlaceId: string; @ApiProperty() destinationName: string;
  @ApiProperty({ type: String, nullable: true }) serviceTypeId: string | null; @ApiProperty({ example: 350.5 }) distanceKm: number; @ApiProperty() durationMinutes: number;
  @ApiProperty({ enum: ['draft', 'active', 'inactive'] }) status: string; @ApiProperty() effectiveFrom: string; @ApiProperty({ type: String, nullable: true }) effectiveUntil: string | null;
}

/* ---------------------------------------------------------------- travel packages */
export class CreatePackageDto {
  @ApiProperty({ example: 'LOCAL_4H' }) @upper() @IsString() @Matches(CODE) code: string;
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(100) name: string;
  @ApiProperty() @IsUUID() serviceTypeId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vehicleCategoryId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(240) includedHours?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) includedKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60) includedDays?: number;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) displayOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveFrom?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601() effectiveUntil?: string | null;
}
export class UpdatePackageDto {
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(240) includedHours?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) includedKm?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60) includedDays?: number;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) displayOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveFrom?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601() effectiveUntil?: string | null;
}
export class PackageQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['draft', 'active', 'inactive'] }) @IsOptional() @IsIn(['draft', 'active', 'inactive']) status?: 'draft' | 'active' | 'inactive';
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vehicleCategoryId?: string;
}
export class PackageDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string; @ApiProperty() serviceTypeId: string;
  @ApiProperty({ type: String, nullable: true }) serviceAreaId: string | null; @ApiProperty({ type: String, nullable: true }) vehicleCategoryId: string | null;
  @ApiProperty({ type: Number, nullable: true }) includedHours: number | null; @ApiProperty({ type: Number, nullable: true }) includedKm: number | null; @ApiProperty({ type: Number, nullable: true }) includedDays: number | null;
  @ApiProperty({ type: String, nullable: true }) description: string | null; @ApiProperty() displayOrder: number;
  @ApiProperty({ enum: ['draft', 'active', 'inactive'] }) status: string; @ApiProperty() effectiveFrom: string; @ApiProperty({ type: String, nullable: true }) effectiveUntil: string | null;
}

/** Reason for a status action. */
export class StatusReasonDto {
  @ApiPropertyOptional({ description: 'Recorded in the audit trail.' }) @IsOptional() @CleanText() @IsString() @MinLength(3) @MaxLength(500) reason?: string;
}

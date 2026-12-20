import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AdminListQuery, MAX_MINOR } from '../common';
import { CleanText } from '../../customers/dto/transforms';

const upper = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));
/** An amount in paise (integer minor units of INR): never a decimal, never negative, bounded. */
const Paise = (description: string, required = false) => applyDecorators(
  required ? ApiProperty({ example: 150000, minimum: 0, maximum: MAX_MINOR, description: `${description} In paise (INR minor units).` })
    : ApiPropertyOptional({ example: 150000, minimum: 0, maximum: MAX_MINOR, description: `${description} In paise (INR minor units).` }),
  ...(required ? [] : [IsOptional()]), Type(() => Number), IsInt(), Min(0), Max(MAX_MINOR));
const Int = (description: string, max: number, min = 0) => applyDecorators(ApiPropertyOptional({ description, minimum: min, maximum: max }), IsOptional(), Type(() => Number), IsInt(), Min(min), Max(max));
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const HANDLINGS = ['included', 'payable_at_actual', 'estimated'] as const;

/* ---------------------------------------------------------------- plans */
export class CreateTariffPlanDto {
  @ApiProperty({ example: 'AIRPORT_SEDAN' }) @upper() @IsString() @Matches(/^[A-Z0-9_]{2,60}$/) code: string;
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty() @IsUUID() serviceTypeId: string;
  @ApiPropertyOptional({ description: 'Omit for "any service area".' }) @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional({ description: 'Omit for "any category".' }) @IsOptional() @IsUUID() vehicleCategoryId?: string;
  @ApiPropertyOptional({ description: 'Omit for "any route".' }) @IsOptional() @IsUUID() routeId?: string;
  @ApiPropertyOptional({ description: 'Required for hourly / package service types.' }) @IsOptional() @IsUUID() packageId?: string;
  @ApiPropertyOptional({ default: 0, description: 'Tie-break between plans of equal specificity; two active plans with the same envelope cannot coexist.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) priority?: number;
}
export class UpdateTariffPlanDto {
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiPropertyOptional({ description: 'Draft plans only.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) priority?: number;
}
export class TariffPlanQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['draft', 'active', 'archived'] }) @IsOptional() @IsIn(['draft', 'active', 'archived']) status?: 'draft' | 'active' | 'archived';
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vehicleCategoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() routeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() packageId?: string;
}
export class TariffPlanDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string; @ApiProperty() serviceTypeId: string;
  @ApiProperty({ type: String, nullable: true }) serviceAreaId: string | null; @ApiProperty({ type: String, nullable: true }) vehicleCategoryId: string | null;
  @ApiProperty({ type: String, nullable: true }) routeId: string | null; @ApiProperty({ type: String, nullable: true }) packageId: string | null;
  @ApiProperty({ enum: ['draft', 'active', 'archived'] }) status: string; @ApiProperty() priority: number;
  @ApiProperty({ description: 'Number of published versions.' }) publishedVersions: number;
}

/* ---------------------------------------------------------------- versions */
export class TariffVersionFieldsDto {
  @Paise('Fixed base fare.') baseFareMinor?: number;
  @Paise('Rate per billable km.') perKmMinor?: number;
  @Paise('Rate per package hour.') perHourMinor?: number;
  @Paise('Minimum billing (base + distance + hourly are topped up to it).') minimumBillingMinor?: number;
  @Int('Km included in the base fare (distance-billed services).', 5000) includedKm?: number;
  @Int('Hours included.', 240) includedHours?: number;
  @Int('Minimum billable km per calendar day (multi-day / round trips).', 5000) minKmPerDay?: number;
  @Paise('Extra km rate, charged at actual after the trip.') extraKmMinor?: number;
  @Paise('Extra hour rate, charged at actual after the trip.') extraHourMinor?: number;
  @Paise('Driver allowance per calendar day (Asia/Kolkata).') driverAllowancePerDayMinor?: number;
  @ApiPropertyOptional({ example: '22:00', description: 'HH:MM, Asia/Kolkata; start inclusive, end exclusive; a start after the end crosses midnight. Set both or neither.' }) @IsOptional() @Matches(TIME) nightWindowStart?: string;
  @ApiPropertyOptional({ example: '06:00' }) @IsOptional() @Matches(TIME) nightWindowEnd?: string;
  @Paise('Night charge, applied once when the pickup or the estimated end is inside the window.') nightChargeMinor?: number;
  @Int('Free waiting minutes.', 1440) waitingFreeMinutes?: number;
  @Paise('Waiting rate per minute after the free minutes, charged at actual.') waitingPerMinuteMinor?: number;
  @ApiPropertyOptional({ enum: HANDLINGS, default: 'payable_at_actual', description: "'estimated' is refused at publish: no toll estimate source exists." }) @IsOptional() @IsIn(HANDLINGS) tollHandling?: (typeof HANDLINGS)[number];
  @ApiPropertyOptional({ enum: HANDLINGS, default: 'payable_at_actual' }) @IsOptional() @IsIn(HANDLINGS) parkingHandling?: (typeof HANDLINGS)[number];
  @ApiPropertyOptional({ enum: ['pickup_to_drop', 'garage_to_garage'], default: 'pickup_to_drop', description: "'garage_to_garage' is refused at publish: not supported by the pricing engine." }) @IsOptional() @IsIn(['pickup_to_drop', 'garage_to_garage']) distanceBasis?: 'pickup_to_drop' | 'garage_to_garage';
  @Paise('Platform fee.') platformFeeMinor?: number;
}
export class CreateTariffVersionDto extends TariffVersionFieldsDto {
  @ApiProperty({ description: 'ISO-8601 instant from which the version applies.' }) @IsISO8601() effectiveFrom: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601() effectiveUntil?: string | null;
}
export class UpdateTariffVersionDto extends TariffVersionFieldsDto {
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveFrom?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601() effectiveUntil?: string | null;
}
export class TariffVersionDto {
  @ApiProperty() id: string; @ApiProperty() tariffPlanId: string; @ApiProperty() versionNumber: number;
  @ApiProperty({ enum: ['draft', 'published', 'retired'] }) status: string;
  @ApiProperty() effectiveFrom: string; @ApiProperty({ type: String, nullable: true }) effectiveUntil: string | null; @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ description: 'All *Minor fields are integers in paise.' }) baseFareMinor: number; @ApiProperty() perKmMinor: number; @ApiProperty() perHourMinor: number;
  @ApiProperty() minimumBillingMinor: number; @ApiProperty({ type: Number, nullable: true }) includedKm: number | null; @ApiProperty({ type: Number, nullable: true }) includedHours: number | null;
  @ApiProperty({ type: Number, nullable: true }) minKmPerDay: number | null; @ApiProperty() extraKmMinor: number; @ApiProperty() extraHourMinor: number;
  @ApiProperty() driverAllowancePerDayMinor: number; @ApiProperty({ type: String, nullable: true }) nightWindowStart: string | null; @ApiProperty({ type: String, nullable: true }) nightWindowEnd: string | null;
  @ApiProperty() nightChargeMinor: number; @ApiProperty() waitingFreeMinutes: number; @ApiProperty() waitingPerMinuteMinor: number;
  @ApiProperty({ enum: HANDLINGS }) tollHandling: string; @ApiProperty({ enum: HANDLINGS }) parkingHandling: string; @ApiProperty() distanceBasis: string; @ApiProperty() platformFeeMinor: number;
  @ApiProperty({ type: String, nullable: true }) publishedAt: string | null; @ApiProperty({ type: String, nullable: true, description: 'SHA-256 over the priced content, set at publication.' }) contentHash: string | null;
}
export class TariffReasonDto {
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MinLength(3) @MaxLength(500) reason?: string;
}

/* ---------------------------------------------------------------- tax rates */
export const TAX_TYPES = ['cgst', 'sgst', 'igst', 'cess', 'tcs', 'other'] as const;
export class CreateTaxRateDto {
  @ApiProperty({ example: 'GST_5' }) @upper() @IsString() @Matches(/^[A-Z0-9_]{2,40}$/) code: string;
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(100) name: string;
  @ApiProperty({ enum: TAX_TYPES }) @IsIn(TAX_TYPES) taxType: (typeof TAX_TYPES)[number];
  @ApiProperty({ example: 500, minimum: 0, maximum: 10000, description: 'Rate in basis points (100 = 1%). The platform ships no rate: it comes from the business and its tax adviser.' }) @Type(() => Number) @IsInt() @Min(0) @Max(10000) rateBps: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[0-9]{4,8}$/) hsnSacCode?: string;
  @ApiProperty({ example: '2030-04-01', description: 'Calendar date (Asia/Kolkata).' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) effectiveFrom: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) effectiveUntil?: string | null;
}
export class TaxRateQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['draft', 'active', 'retired'] }) @IsOptional() @IsIn(['draft', 'active', 'retired']) status?: 'draft' | 'active' | 'retired';
}
export class TaxRateDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string; @ApiProperty({ enum: TAX_TYPES }) taxType: string; @ApiProperty() rateBps: number;
  @ApiProperty({ type: String, nullable: true }) hsnSacCode: string | null; @ApiProperty({ enum: ['draft', 'active', 'retired'] }) status: string;
  @ApiProperty() effectiveFrom: string; @ApiProperty({ type: String, nullable: true }) effectiveUntil: string | null;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { AdminListQuery } from '../common';
import { PLACE_TYPES } from '../catalogue/catalogue.dto';
import { CategoryCardDto, FareLineDto } from '../pricing/journey.dto';
import { MINOR } from '../../../common/swagger/minor-units';

export class PlaceSearchQuery {
  @ApiPropertyOptional({ description: 'Name or code (2+ characters; shorter text is ignored).' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ enum: PLACE_TYPES }) @IsOptional() @IsIn(PLACE_TYPES) placeType?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() cityId?: string;
  @ApiPropertyOptional({ description: 'Pickup discovery only: keep the places the given service area covers (from GET /v1/catalogue/service-areas), using the same PostGIS coverage as journey resolution. An unknown or inactive area answers 404 SERVICE_AREA_NOT_FOUND. It is a convenience filter, never a booking rule: do not use it for drop-off places of an outstation journey, and search and quotation always resolve coverage themselves from the pickup place.' }) @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
export class PackageCatalogueQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceAreaId?: string;
}
export class PublicServiceTypeDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string; @ApiProperty() tripType: string;
  @ApiProperty() requiresReturn: boolean; @ApiProperty({ type: String, nullable: true }) description: string | null;
}
export class PublicServiceAreaCityDto {
  @ApiProperty() id: string; @ApiProperty() name: string;
}
export class PublicServiceAreaDto {
  @ApiProperty() id: string; @ApiProperty({ description: 'Stable code.' }) code: string; @ApiProperty() name: string;
  @ApiProperty({ type: PublicServiceAreaCityDto }) city: PublicServiceAreaCityDto;
  @ApiProperty({ description: 'State of the city.' }) stateName: string;
  @ApiProperty({ example: 'Asia/Kolkata', description: 'IANA time zone of the area.' }) timezone: string;
  @ApiProperty({ minimum: 0, description: 'The earliest a pickup can be, in minutes from now; a search before that answers 422 LEAD_TIME_NOT_MET.' }) minLeadTimeMinutes: number;
}
export class PublicPlaceDto {
  @ApiProperty() id: string; @ApiProperty() placeType: string; @ApiProperty() name: string; @ApiProperty({ type: String, nullable: true }) address: string | null;
  @ApiProperty() latitude: number; @ApiProperty() longitude: number;
}
export class PublicPackageDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string; @ApiProperty() serviceTypeId: string;
  @ApiProperty({ type: String, nullable: true }) vehicleCategoryId: string | null; @ApiProperty({ type: Number, nullable: true }) includedHours: number | null;
  @ApiProperty({ type: Number, nullable: true }) includedKm: number | null; @ApiProperty({ type: Number, nullable: true }) includedDays: number | null; @ApiProperty({ type: String, nullable: true }) description: string | null;
}

export class QuoteStopDto {
  @ApiProperty() sequence: number; @ApiProperty({ enum: ['pickup', 'stop', 'drop', 'return_pickup'] }) type: string; @ApiProperty({ type: String, nullable: true }) placeId: string | null;
  @ApiProperty() address: string; @ApiProperty({ type: String, nullable: true }) plannedAt: string | null;
}
/** A short reference to a catalogue record, as embedded in a quotation. */
export class QuoteRefDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string;
}
export class QuoteDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['active', 'expired', 'accepted', 'superseded', 'cancelled'], description: "'active' becomes 'expired' once expiresAt has passed; an expired quotation can no longer be booked." }) status: string;
  @ApiProperty() createdAt: string; @ApiProperty() expiresAt: string;
  @ApiProperty() pickupAt: string; @ApiProperty() estimatedEndAt: string; @ApiProperty() passengerCount: number;
  @ApiProperty() largeLuggageCount: number; @ApiProperty() smallLuggageCount: number;
  @ApiProperty({ type: Number, nullable: true }) estimatedDistanceKm: number | null; @ApiProperty({ type: Number, nullable: true }) estimatedDurationMinutes: number | null;
  @ApiProperty({ type: QuoteRefDto }) serviceType: QuoteRefDto;
  @ApiProperty({ type: QuoteRefDto }) serviceArea: QuoteRefDto;
  @ApiProperty({ type: CategoryCardDto }) category: CategoryCardDto;
  @ApiProperty({ type: String, nullable: true }) packageId: string | null;
  @ApiProperty({ type: [QuoteStopDto] }) stops: QuoteStopDto[];
  @ApiProperty({ type: String, nullable: true, description: 'The promotion code that was applied (validated, not redeemed).' }) promotionCode: string | null;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ ...MINOR, description: 'Paise.' }) subtotalMinor: number; @ApiProperty({ ...MINOR, description: 'Paise.' }) discountMinor: number;
  @ApiProperty({ ...MINOR, description: 'Paise.' }) taxMinor: number; @ApiProperty({ ...MINOR, description: 'Paise.' }) totalMinor: number;
  @ApiProperty({ ...MINOR, description: 'Paise. Phase 12 reports the full total; the advance rule belongs to the booking phase.' }) amountDueNowMinor: number;
  @ApiProperty({ type: [FareLineDto] }) lines: FareLineDto[];
  @ApiProperty({ description: 'SHA-256 over the pricing snapshot. A quotation never reprices: it is honoured as issued until it expires.' }) priceHash: string;
  @ApiProperty({ description: 'No vehicle is held or promised by a quotation.' }) availabilityGuaranteed: boolean;
}
export class QuoteListQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ['active', 'expired', 'accepted', 'superseded', 'cancelled'] }) @IsOptional() @IsIn(['active', 'expired', 'accepted', 'superseded', 'cancelled']) status?: string;
}
export class AdminQuoteQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['active', 'expired', 'accepted', 'superseded', 'cancelled'] }) @IsOptional() @IsIn(['active', 'expired', 'accepted', 'superseded', 'cancelled']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() createdFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() createdTo?: string;
}

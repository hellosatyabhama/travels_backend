import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { AdminListQuery } from '../common';
import { PLACE_TYPES } from '../catalogue/catalogue.dto';
import { CategoryCardDto, FareLineDto } from '../pricing/journey.dto';

export class PlaceSearchQuery {
  @ApiPropertyOptional({ description: 'Name or code (2+ characters; shorter text is ignored).' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ enum: PLACE_TYPES }) @IsOptional() @IsIn(PLACE_TYPES) placeType?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() cityId?: string;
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
export class QuoteDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['active', 'expired', 'accepted', 'superseded', 'cancelled'], description: "'active' becomes 'expired' once expiresAt has passed; an expired quotation can no longer be booked." }) status: string;
  @ApiProperty() createdAt: string; @ApiProperty() expiresAt: string;
  @ApiProperty() pickupAt: string; @ApiProperty() estimatedEndAt: string; @ApiProperty() passengerCount: number;
  @ApiProperty() largeLuggageCount: number; @ApiProperty() smallLuggageCount: number;
  @ApiProperty({ type: Number, nullable: true }) estimatedDistanceKm: number | null; @ApiProperty({ type: Number, nullable: true }) estimatedDurationMinutes: number | null;
  @ApiProperty() serviceType: { id: string; code: string; name: string };
  @ApiProperty() serviceArea: { id: string; code: string; name: string };
  @ApiProperty({ type: CategoryCardDto }) category: CategoryCardDto;
  @ApiProperty({ type: String, nullable: true }) packageId: string | null;
  @ApiProperty({ type: [QuoteStopDto] }) stops: QuoteStopDto[];
  @ApiProperty({ type: String, nullable: true, description: 'The promotion code that was applied (validated, not redeemed).' }) promotionCode: string | null;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ description: 'Paise.' }) subtotalMinor: number; @ApiProperty({ description: 'Paise.' }) discountMinor: number;
  @ApiProperty({ description: 'Paise.' }) taxMinor: number; @ApiProperty({ description: 'Paise.' }) totalMinor: number;
  @ApiProperty({ description: 'Paise. Phase 12 reports the full total; the advance rule belongs to the booking phase.' }) amountDueNowMinor: number;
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

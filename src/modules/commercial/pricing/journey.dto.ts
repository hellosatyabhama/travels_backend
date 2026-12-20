import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { CleanText } from '../../customers/dto/transforms';
import { MINOR } from '../../../common/swagger/minor-units';

/** Instants must carry an explicit offset (`Z` or `+05:30`): a time without one would be guessed. */
const WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
const OFFSET_MSG = 'must be an ISO-8601 instant with an explicit offset, e.g. 2030-01-10T10:00:00+05:30';

export class JourneyDto {
  @ApiProperty({ description: 'From GET /v1/catalogue/service-types.' }) @IsUUID() serviceTypeId: string;
  @ApiProperty({ description: 'From GET /v1/catalogue/places.' }) @IsUUID() pickupPlaceId: string;
  @ApiPropertyOptional({ description: 'Required for distance-billed services, not accepted for hourly/package services.' }) @IsOptional() @IsUUID() dropPlaceId?: string;
  @ApiProperty({ example: '2030-01-10T10:00:00+05:30', description: 'Pickup instant (offset required).' }) @IsString() @Matches(WITH_OFFSET, { message: `pickupAt ${OFFSET_MSG}` }) pickupAt: string;
  @ApiPropertyOptional({ example: '2030-01-12T08:00:00+05:30', description: 'Departure from the destination for return and multi-day services (offset required). Not accepted otherwise.' })
  @IsOptional() @IsString() @Matches(WITH_OFFSET, { message: `returnAt ${OFFSET_MSG}` }) returnAt?: string;
  @ApiPropertyOptional({ description: 'Required for hourly/package services (from GET /v1/catalogue/packages).' }) @IsOptional() @IsUUID() packageId?: string;
  @ApiProperty({ minimum: 1, maximum: 16, description: 'Passengers excluding the driver or rider.' }) @Type(() => Number) @IsInt() @Min(1) @Max(16) passengerCount: number;
  @ApiPropertyOptional({ default: 0, maximum: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50) largeLuggageCount?: number;
  @ApiPropertyOptional({ default: 0, maximum: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50) smallLuggageCount?: number;
}
export class EstimateDto extends JourneyDto {
  @ApiProperty() @IsUUID() vehicleCategoryId: string;
  @ApiPropertyOptional({ description: 'Validated, never consumed: a quotation does not redeem a promotion.' }) @IsOptional() @CleanText() @IsString() @MinLength(3) @MaxLength(40) promotionCode?: string;
}
export class CreateQuoteDto extends EstimateDto {}

export class FareLineDto {
  @ApiProperty({ example: 'distance_charge', description: 'Stable component code.' }) componentCode: string;
  @ApiProperty({ enum: ['charge', 'discount', 'tax'] }) lineKind: string;
  @ApiProperty({ enum: ['included', 'estimated', 'payable_at_actual'], description: "payable_at_actual lines are NOT in the total: they are charged after the trip." }) chargeStatus: string;
  @ApiProperty({ description: 'false = shown for transparency only, not part of totalMinor.' }) countsTowardTotal: boolean;
  @ApiProperty() description: string;
  @ApiProperty({ example: '120.50', description: 'Decimal string.' }) quantity: string;
  @ApiProperty({ ...MINOR, description: 'Paise.' }) unitAmountMinor: number;
  @ApiProperty({ ...MINOR, description: 'Paise; negative for a discount.' }) amountMinor: number;
}
export class FareDto {
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ ...MINOR, description: 'Paise (integer minor units). Never a decimal.' }) subtotalMinor: number;
  @ApiProperty({ ...MINOR, description: 'Paise.' }) discountMinor: number;
  @ApiProperty({ ...MINOR, description: 'Paise.' }) taxMinor: number;
  @ApiProperty({ ...MINOR, description: 'Paise. = subtotalMinor - discountMinor + taxMinor' }) totalMinor: number;
  @ApiProperty({ type: [FareLineDto] }) lines: FareLineDto[];
}
export class CategoryCardDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string; @ApiProperty() vehicleClass: string;
  @ApiProperty({ type: Number, nullable: true }) minPassengerCapacity: number | null; @ApiProperty() passengerCapacity: number;
  @ApiProperty() largeLuggageCapacity: number; @ApiProperty() smallLuggageCapacity: number; @ApiProperty() acAvailable: boolean;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
}
export class SearchItemDto {
  @ApiProperty({ type: CategoryCardDto }) category: CategoryCardDto;
  @ApiProperty({ type: FareDto, description: 'A price indication, not a booking and not a guarantee that a vehicle is free.' }) fare: FareDto;
}
export class SearchResultDto {
  @ApiProperty() serviceTypeId: string; @ApiProperty() serviceAreaId: string; @ApiProperty() pickupAt: string; @ApiProperty() estimatedEndAt: string;
  @ApiProperty({ type: Number, nullable: true }) distanceKm: number | null; @ApiProperty({ type: Number, nullable: true }) durationMinutes: number | null;
  @ApiProperty({ type: [SearchItemDto] }) items: SearchItemDto[];
  @ApiProperty({ description: 'Always false in Phase 12: no inventory is checked or held.' }) availabilityGuaranteed: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'Why items is empty (e.g. NO_CATEGORY_FOR_LOAD, TARIFF_NOT_CONFIGURED); null when items are returned.' }) reason: string | null;
}

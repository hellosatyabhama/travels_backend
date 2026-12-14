import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { CleanText, ToBool } from '../../customers/dto/transforms';

export const VEHICLE_CLASSES = ['hatchback', 'sedan', 'suv', 'mpv', 'van', 'tempo_traveller', 'mini_bus', 'motorcycle', 'scooter', 'other'] as const;
export const CATEGORY_STATUSES = ['draft', 'active', 'inactive'] as const;
export const OPERATING_ELIGIBILITIES = ['eligible', 'compliance_pending'] as const;
export const CATEGORY_SORT = ['displayOrder', 'name', 'code', 'passengerCapacity', 'rankOrder', 'status', 'createdAt'] as const;
const upperCode = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));

export class CategoryFeatureDto {
  @ApiProperty({ example: 'AIR_CONDITIONING', description: 'UPPER_SNAKE code, 2-60 chars.' }) @upperCode() @IsString() @Matches(/^[A-Z0-9_]{2,60}$/)
  code: string;

  @ApiProperty({ example: 'Air conditioning', maxLength: 120 }) @CleanText() @IsString() @MinLength(2) @MaxLength(120)
  label: string;
}

/**
 * Creation allow-list. `status` is NOT accepted: every category starts as draft and is activated through its own action
 * (completeness gate). Image, pricing and ownership fields do not exist on this resource.
 */
export class CreateCategoryDto {
  @ApiProperty({ example: 'COMPACT_SUV', description: 'Immutable after creation. UPPER_SNAKE (A-Z, 0-9, _), 2-40 chars.' })
  @upperCode() @IsString() @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'code must be 2-40 characters of A-Z, 0-9 and _' })
  code: string;

  @ApiProperty({ example: 'Compact SUV', maxLength: 100 }) @CleanText() @IsString() @MinLength(2) @MaxLength(100)
  name: string;

  @ApiProperty({ enum: VEHICLE_CLASSES, example: 'suv', description: "A class other than 'other' is required to activate." }) @IsIn(VEHICLE_CLASSES)
  vehicleClass: (typeof VEHICLE_CLASSES)[number];

  @ApiProperty({ example: 5, minimum: 1, maximum: 16, description: 'Maximum passengers, driver or rider excluded.' }) @Type(() => Number) @IsInt() @Min(1) @Max(16)
  passengerCapacity: number;

  @ApiPropertyOptional({ example: 4, minimum: 1, maximum: 16, nullable: true, description: 'Minimum passengers, driver or rider excluded; must not exceed passengerCapacity. Omit or null for no lower bound.' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(16)
  minPassengerCapacity?: number | null;

  @ApiPropertyOptional({ example: 2, default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50)
  largeLuggageCapacity?: number;

  @ApiPropertyOptional({ example: 2, default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50)
  smallLuggageCapacity?: number;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean()
  acAvailable?: boolean;

  @ApiPropertyOptional({ example: 20, default: 0, description: 'Relative size rank used by later services; not a price.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(32000)
  rankOrder?: number;

  @ApiPropertyOptional({ example: 20, default: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(32000)
  displayOrder?: number;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ type: [CategoryFeatureDto], description: 'Up to 30 features.' }) @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => CategoryFeatureDto)
  features?: CategoryFeatureDto[];
}

/**
 * Partial update. `code` and `status` are not editable here (rename is blocked because codes are referenced by pricing and
 * search; status changes use activate/deactivate). `features`, when present, REPLACES the whole feature list.
 */
export class UpdateCategoryDto {
  @ApiPropertyOptional({ maxLength: 100 }) @ValidateIf((_, v) => v !== undefined) @CleanText() @IsNotEmpty() @IsString() @MinLength(2) @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: VEHICLE_CLASSES }) @IsOptional() @IsIn(VEHICLE_CLASSES)
  vehicleClass?: (typeof VEHICLE_CLASSES)[number];

  @ApiPropertyOptional({ minimum: 1, maximum: 16 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(16)
  passengerCapacity?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 16, nullable: true }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(16)
  minPassengerCapacity?: number | null;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50)
  largeLuggageCapacity?: number;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50)
  smallLuggageCapacity?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  acAvailable?: boolean;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(32000)
  rankOrder?: number;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(32000)
  displayOrder?: number;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ type: [CategoryFeatureDto] }) @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => CategoryFeatureDto)
  features?: CategoryFeatureDto[];
}

export class CategoryStatusActionDto {
  @ApiPropertyOptional({ minLength: 5, maxLength: 500, description: 'Mandatory to deactivate; optional to activate.' }) @IsOptional() @CleanText() @IsString() @MinLength(5) @MaxLength(500)
  reason?: string;
}

export class OperatingEligibilityDto {
  @ApiProperty({ enum: OPERATING_ELIGIBILITIES }) @IsIn(OPERATING_ELIGIBILITIES)
  operatingEligibility: (typeof OPERATING_ELIGIBILITIES)[number];

  @ApiProperty({ minLength: 5, maxLength: 500, description: 'Why: for `eligible`, which jurisdiction-specific compliance was verified and where it is recorded.' }) @CleanText() @IsString() @MinLength(5) @MaxLength(500)
  reason: string;
}

export class CategoryQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Name or code (contains, 2+ chars).', maxLength: 100 }) @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: CATEGORY_STATUSES }) @IsOptional() @IsIn(CATEGORY_STATUSES)
  status?: (typeof CATEGORY_STATUSES)[number];

  @ApiPropertyOptional({ enum: VEHICLE_CLASSES }) @IsOptional() @IsIn(VEHICLE_CLASSES)
  vehicleClass?: (typeof VEHICLE_CLASSES)[number];

  @ApiPropertyOptional({ description: 'Categories whose maximum capacity is at least this many passengers.', minimum: 1, maximum: 16 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(16)
  minSeats?: number;

  @ApiPropertyOptional({ description: 'Categories whose maximum capacity is at most this many passengers.', minimum: 1, maximum: 16 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(16)
  maxSeats?: number;

  @ApiPropertyOptional({ description: 'Only categories with (true) or without (false) air conditioning.' }) @IsOptional() @ToBool() @IsBoolean()
  acAvailable?: boolean;

  @ApiPropertyOptional({ enum: OPERATING_ELIGIBILITIES }) @IsOptional() @IsIn(OPERATING_ELIGIBILITIES)
  operatingEligibility?: (typeof OPERATING_ELIGIBILITIES)[number];

  @ApiPropertyOptional({ enum: CATEGORY_SORT, default: 'displayOrder' }) @IsOptional() @IsIn(CATEGORY_SORT)
  sortBy?: (typeof CATEGORY_SORT)[number];

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' }) @IsOptional() @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class CategoryFeatureViewDto {
  @ApiProperty() code: string;
  @ApiProperty() label: string;
}

export class CategoryReferencesDto {
  @ApiProperty({ description: 'Live vehicles registered in this category.' }) vehicles: number;
  @ApiProperty() tariffPlans: number;
  @ApiProperty() packages: number;
  @ApiProperty() bookings: number;
}

export class CategoryListItemDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'COMPACT_SUV' }) code: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: VEHICLE_CLASSES }) vehicleClass: string;
  @ApiProperty({ enum: CATEGORY_STATUSES }) status: string;
  @ApiProperty({ enum: OPERATING_ELIGIBILITIES, description: 'Commercial operating eligibility, separate from status. Customer-facing use needs status active AND eligible.' }) operatingEligibility: string;
  @ApiProperty({ nullable: true }) minPassengerCapacity: number | null;
  @ApiProperty() passengerCapacity: number;
  @ApiProperty() largeLuggageCapacity: number;
  @ApiProperty() smallLuggageCapacity: number;
  @ApiProperty() acAvailable: boolean;
  @ApiProperty() rankOrder: number;
  @ApiProperty() displayOrder: number;
}

export class CategoryDetailDto extends CategoryListItemDto {
  @ApiProperty({ nullable: true }) description: string | null;
  @ApiProperty({ type: [CategoryFeatureViewDto] }) features: CategoryFeatureViewDto[];
  @ApiProperty({ type: CategoryReferencesDto }) references: CategoryReferencesDto;
  @ApiProperty({ type: [String], description: 'Reasons activation would be refused right now.' }) incomplete: string[];
  @ApiProperty({ type: [String], enum: ['activate', 'deactivate'] }) allowedActions: string[];
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
}

export class CategoryStatusResultDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: CATEGORY_STATUSES }) status: string;
  @ApiProperty({ type: [String] }) allowedActions: string[];
}

export class CategoryListDto {
  @ApiProperty({ type: [CategoryListItemDto] }) items: CategoryListItemDto[];
  @ApiProperty() pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}

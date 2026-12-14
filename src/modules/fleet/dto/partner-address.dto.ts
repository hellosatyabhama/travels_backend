import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { CleanText } from '../../customers/dto/transforms';

export const PARTNER_ADDRESS_TYPES = ['registered', 'operating', 'billing'] as const;
const country = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));
const postal = () => Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || null : value));

/**
 * Creation allow-list. `partnerId` comes from the URL (never the body). Latitude and longitude are an unverified
 * administrator-entered position (no geocoding provider is used) and must be given together.
 */
export class CreatePartnerAddressDto {
  @ApiProperty({ enum: PARTNER_ADDRESS_TYPES }) @IsIn(PARTNER_ADDRESS_TYPES)
  addressType: (typeof PARTNER_ADDRESS_TYPES)[number];

  @ApiProperty({ example: '12 Example Street', minLength: 2, maxLength: 200 }) @CleanText() @IsString() @MinLength(2) @MaxLength(200)
  line1: string;

  @ApiPropertyOptional({ maxLength: 200, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(200)
  line2?: string | null;

  @ApiProperty({ example: 'Bengaluru', maxLength: 100 }) @CleanText() @IsString() @MinLength(2) @MaxLength(100)
  city: string;

  @ApiPropertyOptional({ example: 'Karnataka', maxLength: 100, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(100)
  stateName?: string | null;

  @ApiPropertyOptional({ example: '560001', maxLength: 12, nullable: true }) @IsOptional() @postal() @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/, { message: 'postalCode is not a valid postal code' })
  postalCode?: string | null;

  @ApiPropertyOptional({ example: 'IN', default: 'IN', description: 'ISO 3166-1 alpha-2.' }) @IsOptional() @country() @Matches(/^[A-Z]{2}$/)
  countryCode?: string;

  @ApiPropertyOptional({ example: 12.9716, minimum: -90, maximum: 90, nullable: true, description: 'With longitude, or both omitted/null. Unverified.' })
  @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-90) @Max(90)
  latitude?: number | null;

  @ApiPropertyOptional({ example: 77.5946, minimum: -180, maximum: 180, nullable: true })
  @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-180) @Max(180)
  longitude?: number | null;

  @ApiPropertyOptional({ default: false, description: 'Makes this the primary address of its type; the previous primary of that type is demoted in the same transaction.' }) @IsOptional() @IsBoolean()
  isPrimary?: boolean;
}

/** Partial update. `addressType` is immutable (remove and re-create). null clears an optional field. */
export class UpdatePartnerAddressDto {
  @ApiPropertyOptional({ maxLength: 200 }) @ValidateIf((_, v) => v !== undefined) @CleanText() @IsString() @MinLength(2) @MaxLength(200)
  line1?: string;

  @ApiPropertyOptional({ maxLength: 200, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(200)
  line2?: string | null;

  @ApiPropertyOptional({ maxLength: 100 }) @ValidateIf((_, v) => v !== undefined) @CleanText() @IsString() @MinLength(2) @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ maxLength: 100, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(100)
  stateName?: string | null;

  @ApiPropertyOptional({ maxLength: 12, nullable: true }) @IsOptional() @postal() @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/, { message: 'postalCode is not a valid postal code' })
  postalCode?: string | null;

  @ApiPropertyOptional() @IsOptional() @country() @Matches(/^[A-Z]{2}$/)
  countryCode?: string;

  @ApiPropertyOptional({ minimum: -90, maximum: 90, nullable: true }) @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-90) @Max(90)
  latitude?: number | null;

  @ApiPropertyOptional({ minimum: -180, maximum: 180, nullable: true }) @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-180) @Max(180)
  longitude?: number | null;

  @ApiPropertyOptional({ description: 'true makes it the primary of its type (demoting the previous one); false is refused when it is the only way to leave a type without primary: set another address primary instead.' }) @IsOptional() @IsBoolean()
  isPrimary?: boolean;
}

export class PartnerAddressDto {
  @ApiProperty() id: string;
  @ApiProperty() partnerId: string;
  @ApiProperty({ enum: PARTNER_ADDRESS_TYPES }) addressType: string;
  @ApiProperty() line1: string;
  @ApiProperty({ nullable: true }) line2: string | null;
  @ApiProperty() city: string;
  @ApiProperty({ nullable: true }) stateName: string | null;
  @ApiProperty({ nullable: true }) postalCode: string | null;
  @ApiProperty() countryCode: string;
  @ApiProperty({ nullable: true }) latitude: number | null;
  @ApiProperty({ nullable: true }) longitude: number | null;
  @ApiProperty() isPrimary: boolean;
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
}

export class PartnerAddressListDto {
  @ApiProperty({ type: [PartnerAddressDto] }) items: PartnerAddressDto[];
}

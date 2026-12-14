import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { AdminListQuery, MAX_MINOR } from '../common';
import { CleanText } from '../../customers/dto/transforms';

const upper = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));
const OptPaise = (d: string) => applyDecorators(ApiPropertyOptional({ minimum: 0, maximum: MAX_MINOR, description: `${d} In paise.` }), IsOptional(), Type(() => Number), IsInt(), Min(0), Max(MAX_MINOR));

export class PromotionRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceAreaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vehicleCategoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() routeId?: string;
}
export class CreatePromotionDto {
  @ApiProperty({ example: 'WELCOME_TEST', description: 'A-Z, 0-9, _ and -, 3-40 chars.' }) @upper() @IsString() @Matches(/^[A-Z0-9_-]{3,40}$/) code: string;
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
  @ApiProperty({ enum: ['percent', 'flat'] }) @IsIn(['percent', 'flat']) discountType: 'percent' | 'flat';
  @ApiPropertyOptional({ minimum: 1, maximum: 10000, description: 'percent: basis points (100 = 1%).' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) discountBps?: number;
  @OptPaise('flat: the discount.') discountAmountMinor?: number;
  @OptPaise('Cap on a percent discount.') maxDiscountMinor?: number;
  @OptPaise('Minimum fare subtotal for the promotion to apply.') minBookingAmountMinor?: number;
  @ApiProperty() @IsISO8601() validFrom: string;
  @ApiProperty() @IsISO8601() validUntil: string;
  @ApiPropertyOptional({ description: 'Enforced when a booking redeems it (Phase 13/14); a quotation only checks it.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000_000) totalRedemptionLimit?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) perUserLimit?: number;
  @ApiPropertyOptional({ type: [PromotionRuleDto], description: 'Scope. Within one dimension any listed value matches; across dimensions all must match. No rules = applies everywhere.' })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PromotionRuleDto) rules?: PromotionRuleDto[];
}
export class UpdatePromotionDto {
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional({ description: 'Draft only.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) discountBps?: number;
  @OptPaise('Draft only.') discountAmountMinor?: number;
  @OptPaise('Draft only.') maxDiscountMinor?: number;
  @OptPaise('Draft only.') minBookingAmountMinor?: number;
  @ApiPropertyOptional({ description: 'Draft only.' }) @IsOptional() @IsISO8601() validFrom?: string;
  @ApiPropertyOptional({ description: 'May be extended while active or paused.' }) @IsOptional() @IsISO8601() validUntil?: string;
  @ApiPropertyOptional({ description: 'Draft only.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000_000) totalRedemptionLimit?: number;
  @ApiPropertyOptional({ description: 'Draft only.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) perUserLimit?: number;
  @ApiPropertyOptional({ type: [PromotionRuleDto], description: 'Replaces the rules; draft only.' }) @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PromotionRuleDto) rules?: PromotionRuleDto[];
}
export class PromotionQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: ['draft', 'active', 'paused', 'expired'] }) @IsOptional() @IsIn(['draft', 'active', 'paused', 'expired']) status?: 'draft' | 'active' | 'paused' | 'expired';
}
export class PromotionDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty() name: string; @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty({ enum: ['percent', 'flat'] }) discountType: string; @ApiProperty({ type: Number, nullable: true }) discountBps: number | null; @ApiProperty({ type: Number, nullable: true }) discountAmountMinor: number | null;
  @ApiProperty({ type: Number, nullable: true }) maxDiscountMinor: number | null; @ApiProperty() minBookingAmountMinor: number; @ApiProperty() validFrom: string; @ApiProperty() validUntil: string;
  @ApiProperty({ type: Number, nullable: true }) totalRedemptionLimit: number | null; @ApiProperty({ type: Number, nullable: true }) perUserLimit: number | null;
  @ApiProperty({ enum: ['draft', 'active', 'paused', 'expired'] }) status: string; @ApiProperty({ type: [PromotionRuleDto] }) rules: PromotionRuleDto[];
}

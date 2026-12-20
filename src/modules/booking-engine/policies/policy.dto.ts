import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { CleanText } from '../../customers/dto/transforms';
import { AdminListQuery } from '../../commercial/common';

export const POLICY_TYPES = ['cancellation', 'rescheduling'] as const;
export type PolicyType = (typeof POLICY_TYPES)[number];
export const MAX_MINOR = 1_000_000_000_000;

/** One tier: it applies when the hours between the request and the pickup are in [minHoursBeforePickup, maxHoursBeforePickup). */
export class PolicyRuleInDto {
  @ApiProperty({ minimum: 0, description: 'Lower bound in hours before pickup (inclusive).' }) @Type(() => Number) @IsInt() @Min(0) @Max(100000) minHoursBeforePickup: number;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Upper bound in hours (exclusive). Null for the last, open-ended tier.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) maxHoursBeforePickup?: number | null;
  @ApiPropertyOptional({ enum: ['none', 'flat', 'percent_of_total', 'percent_of_paid'], description: 'Cancellation only.' }) @IsOptional() @IsIn(['none', 'flat', 'percent_of_total', 'percent_of_paid']) chargeType?: string;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Cancellation, flat charge in paise.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_MINOR) chargeAmountMinor?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Cancellation, percentage charge in basis points (0-10000).' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) chargeBps?: number | null;
  @ApiPropertyOptional({ description: 'Cancellation: share of the amount paid (after the charge) that is refundable, in basis points.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) refundableBps?: number;
  @ApiPropertyOptional({ description: 'Rescheduling only: whether a change is permitted in this tier.' }) @IsOptional() @IsBoolean() isAllowed?: boolean;
  @ApiPropertyOptional({ enum: ['none', 'flat', 'percent_of_total'], description: 'Rescheduling only.' }) @IsOptional() @IsIn(['none', 'flat', 'percent_of_total']) feeType?: string;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Rescheduling, flat fee in paise.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_MINOR) feeAmountMinor?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Rescheduling, percentage fee in basis points.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) feeBps?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Rescheduling: how many changes one booking may have in total. Null = unlimited.' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) maxReschedules?: number | null;
}

export class CreatePolicyDefinitionDto {
  @ApiProperty({ example: 'STANDARD_CANCELLATION', description: 'Immutable. A-Z, 0-9 and _.' }) @IsString() @Matches(/^[A-Z0-9_]{2,60}$/) code: string;
  @ApiProperty({ enum: POLICY_TYPES }) @IsIn(POLICY_TYPES) policyType: PolicyType;
  @ApiProperty() @CleanText() @IsString() @MinLength(2) @MaxLength(150) name: string;
  @ApiPropertyOptional() @IsOptional() @CleanText() @IsString() @MaxLength(1000) description?: string;
}

export class CreatePolicyVersionDto {
  @ApiProperty({ description: 'Start of validity (ISO-8601 with an offset).' }) @IsISO8601({ strict: true }) effectiveFrom: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'End of validity (exclusive); null = open-ended.' }) @IsOptional() @IsISO8601({ strict: true }) effectiveUntil?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Text the customer acknowledges when booking.' }) @IsOptional() @CleanText() @IsString() @MaxLength(4000) acknowledgementText?: string | null;
  @ApiProperty({ type: [PolicyRuleInDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PolicyRuleInDto) rules: PolicyRuleInDto[];
}
export class UpdatePolicyVersionDto {
  @ApiPropertyOptional() @IsOptional() @IsISO8601({ strict: true }) effectiveFrom?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsISO8601({ strict: true }) effectiveUntil?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(4000) acknowledgementText?: string | null;
  @ApiPropertyOptional({ type: [PolicyRuleInDto], description: 'When sent, replaces every rule of the draft.' }) @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PolicyRuleInDto) rules?: PolicyRuleInDto[];
}
export class RetirePolicyVersionDto {
  @ApiProperty({ description: 'Why the version is being retired or end-dated (audited).' }) @CleanText() @IsString() @MinLength(5) @MaxLength(500) reason: string;
  @ApiPropertyOptional({ description: 'A FUTURE instant: the version stays published and ends then, so a successor can take over without a gap. Omit to retire now.' }) @IsOptional() @IsISO8601({ strict: true }) effectiveUntil?: string;
}
export class PolicyQuery extends AdminListQuery {
  @ApiPropertyOptional({ enum: POLICY_TYPES }) @IsOptional() @IsIn(POLICY_TYPES) policyType?: PolicyType;
}

export class PolicyRuleDto {
  @ApiProperty() minHoursBeforePickup: number; @ApiProperty({ type: Number, nullable: true }) maxHoursBeforePickup: number | null;
  @ApiProperty({ type: String, nullable: true }) chargeType: string | null; @ApiProperty({ type: Number, nullable: true }) chargeAmountMinor: number | null; @ApiProperty({ type: Number, nullable: true }) chargeBps: number | null;
  @ApiProperty({ type: Number, nullable: true }) refundableBps: number | null;
  @ApiProperty({ type: Boolean, nullable: true }) isAllowed: boolean | null; @ApiProperty({ type: String, nullable: true }) feeType: string | null;
  @ApiProperty({ type: Number, nullable: true }) feeAmountMinor: number | null; @ApiProperty({ type: Number, nullable: true }) feeBps: number | null; @ApiProperty({ type: Number, nullable: true }) maxReschedules: number | null;
}
export class PolicyVersionDto {
  @ApiProperty() id: string; @ApiProperty() definitionId: string; @ApiProperty() definitionCode: string; @ApiProperty({ enum: POLICY_TYPES }) policyType: string;
  @ApiProperty() versionNumber: number; @ApiProperty({ enum: ['draft', 'published', 'retired'] }) status: string;
  @ApiProperty() effectiveFrom: string; @ApiProperty({ type: String, nullable: true }) effectiveUntil: string | null;
  @ApiProperty({ type: String, nullable: true }) acknowledgementText: string | null; @ApiProperty({ type: String, nullable: true }) publishedAt: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'SHA-256 of the published content (integrity checksum, not a signature).' }) contentHash: string | null;
  @ApiProperty({ type: [PolicyRuleDto] }) rules: PolicyRuleDto[];
}
export class PolicyDefinitionDto {
  @ApiProperty() id: string; @ApiProperty() code: string; @ApiProperty({ enum: POLICY_TYPES }) policyType: string; @ApiProperty() name: string;
  @ApiProperty({ type: String, nullable: true }) description: string | null; @ApiProperty() versionCount: number;
  @ApiProperty({ type: [PolicyVersionDto], required: false, description: 'Only on the detail route: newest first, rules included.' }) versions?: PolicyVersionDto[];
}

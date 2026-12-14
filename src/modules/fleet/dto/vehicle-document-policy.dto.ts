import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Matches, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { CleanText } from '../../customers/dto/transforms';
import { VEHICLE_CLASSES } from './category.dto';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const POLICY_STATUSES = ['draft', 'active', 'retired'] as const;
export const POLICY_REQUIREMENTS = ['required', 'optional'] as const;

export class CreateDocumentPolicyDto {
  @ApiProperty({ example: 'VEHICLE_INSURANCE', description: 'An ACTIVE vehicle document type code.' }) @IsString() @Matches(/^[A-Z0-9_]{2,60}$/)
  documentTypeCode: string;

  @ApiPropertyOptional({ enum: VEHICLE_CLASSES, description: 'Omit to match every vehicle class.' }) @IsOptional() @IsIn(VEHICLE_CLASSES)
  vehicleClass?: (typeof VEHICLE_CLASSES)[number];

  @ApiPropertyOptional({ description: 'Only where a specific category genuinely differs from its class.' }) @IsOptional() @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'Operating jurisdiction: state. Omit for any.' }) @IsOptional() @IsUUID()
  stateId?: string;

  @ApiPropertyOptional({ description: 'Operating jurisdiction: city (its state must match stateId when both are given).' }) @IsOptional() @IsUUID()
  cityId?: string;

  @ApiProperty({ enum: POLICY_REQUIREMENTS }) @IsIn(POLICY_REQUIREMENTS)
  requirement: (typeof POLICY_REQUIREMENTS)[number];

  @ApiPropertyOptional({ example: '2026-01-01', description: 'Default: today (business time zone).' }) @IsOptional() @Matches(DAY)
  effectiveFrom?: string;

  @ApiPropertyOptional({ example: '2027-12-31', description: 'Inclusive. Omit for open-ended.' }) @IsOptional() @Matches(DAY)
  effectiveUntil?: string;

  @ApiPropertyOptional({ maxLength: 300, description: 'Reference to the APPROVED internal or legal source of this requirement. Free text; the platform asserts no statute.' })
  @IsOptional() @CleanText() @IsString() @MaxLength(300)
  sourceReference?: string;
}

/** Draft policies only. The scope (document type, class, category, state, city) is immutable: retire and create a new policy instead. */
export class UpdateDocumentPolicyDto {
  @ApiPropertyOptional({ enum: POLICY_REQUIREMENTS }) @IsOptional() @IsIn(POLICY_REQUIREMENTS)
  requirement?: (typeof POLICY_REQUIREMENTS)[number];

  @ApiPropertyOptional() @IsOptional() @Matches(DAY)
  effectiveFrom?: string;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Matches(DAY)
  effectiveUntil?: string;

  @ApiPropertyOptional({ maxLength: 300 }) @IsOptional() @CleanText() @IsString() @MaxLength(300)
  sourceReference?: string;
}

export class PolicyReasonDto {
  @ApiProperty({ minLength: 5, maxLength: 500 }) @CleanText() @IsString() @MinLength(5) @MaxLength(500)
  reason: string;
}

export class PolicyQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @Matches(/^[A-Z0-9_]{2,60}$/)
  documentTypeCode?: string;

  @ApiPropertyOptional({ enum: POLICY_STATUSES }) @IsOptional() @IsIn(POLICY_STATUSES)
  status?: (typeof POLICY_STATUSES)[number];

  @ApiPropertyOptional({ enum: VEHICLE_CLASSES }) @IsOptional() @IsIn(VEHICLE_CLASSES)
  vehicleClass?: (typeof VEHICLE_CLASSES)[number];
}

export class DocumentPolicyDto {
  @ApiProperty() id: string;
  @ApiProperty() documentTypeCode: string;
  @ApiProperty({ nullable: true }) vehicleClass: string | null;
  @ApiProperty({ nullable: true }) categoryId: string | null;
  @ApiProperty({ nullable: true }) stateId: string | null;
  @ApiProperty({ nullable: true }) cityId: string | null;
  @ApiProperty({ enum: POLICY_REQUIREMENTS }) requirement: string;
  @ApiProperty() effectiveFrom: string;
  @ApiProperty({ nullable: true }) effectiveUntil: string | null;
  @ApiProperty({ enum: POLICY_STATUSES }) status: string;
  @ApiProperty({ nullable: true }) sourceReference: string | null;
  @ApiProperty({ nullable: true }) approvedAt: string | null;
  @ApiProperty() createdAt: string;
}

export class DocumentPolicyListDto {
  @ApiProperty({ type: [DocumentPolicyDto] }) items: DocumentPolicyDto[];
  @ApiProperty() pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}

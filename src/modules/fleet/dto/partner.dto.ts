import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { CleanText, E164 } from '../../customers/dto/transforms';

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const upper = () => Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase() || null : value));
const lowerEmail = () => Transform(({ value }) => (typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() || null : value));

export const PARTNER_TYPES = ['individual', 'business'] as const;
export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'suspended'] as const;
export const OPERATIONAL_STATUSES = ['inactive', 'active', 'suspended'] as const;
export const PARTNER_SORT = ['createdAt', 'legalName', 'approvalStatus', 'operationalStatus'] as const;

/**
 * Creation allow-list. Approval and operational status, approver, self-service enablement and PAN are deliberately NOT
 * accepted: the global pipe (whitelist + forbidNonWhitelisted) rejects them. PAN is held back until it can be stored
 * encrypted (decision D-14, planned with the licence encryption batch).
 */
export class CreatePartnerDto {
  @ApiProperty({ enum: PARTNER_TYPES, example: 'business' }) @IsIn(PARTNER_TYPES)
  partnerType: (typeof PARTNER_TYPES)[number];

  @ApiProperty({ example: 'Example Travels Pvt Ltd', minLength: 2, maxLength: 200 }) @CleanText() @IsString() @MinLength(2) @MaxLength(200)
  legalName: string;

  @ApiPropertyOptional({ example: 'Example Travels', maxLength: 200, nullable: true }) @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(200)
  tradeName?: string | null;

  @ApiPropertyOptional({ example: '29ABCDE1234F1Z5', description: 'Format only; the check digit is not verified.', nullable: true })
  @IsOptional() @upper() @Matches(GSTIN_RE, { message: 'gstin must be a valid 15-character GSTIN' })
  gstin?: string | null;

  @ApiProperty({ example: 'Asha Example', minLength: 2, maxLength: 150 }) @CleanText() @IsString() @MinLength(2) @MaxLength(150)
  contactName: string;

  @ApiPropertyOptional({ example: 'ops@example.test', nullable: true }) @IsOptional() @lowerEmail() @IsEmail() @MaxLength(254)
  contactEmail?: string | null;

  @ApiProperty({ example: '+919800000000', description: 'Normalised to E.164 (Indian numbers may omit +91).' })
  @E164() @IsString() @Matches(/^\+[1-9][0-9]{7,14}$/, { message: 'contactPhone must be a valid phone number' })
  contactPhone: string;
}

/** Partial update. partnerType, statuses, approver, self-service and PAN are not editable here. null clears an optional field. */
export class UpdatePartnerDto {
  @ApiPropertyOptional({ maxLength: 200 }) @ValidateIf((_, v) => v !== undefined) @CleanText() @IsNotEmpty() @IsString() @MinLength(2) @MaxLength(200)
  legalName?: string;

  @ApiPropertyOptional({ maxLength: 200, nullable: true }) @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(200)
  tradeName?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @upper() @Matches(GSTIN_RE, { message: 'gstin must be a valid 15-character GSTIN' })
  gstin?: string | null;

  @ApiPropertyOptional({ maxLength: 150 }) @ValidateIf((_, v) => v !== undefined) @CleanText() @IsNotEmpty() @IsString() @MinLength(2) @MaxLength(150)
  contactName?: string;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @lowerEmail() @IsEmail() @MaxLength(254)
  contactEmail?: string | null;

  @ApiPropertyOptional() @ValidateIf((_, v) => v !== undefined) @E164() @IsString() @Matches(/^\+[1-9][0-9]{7,14}$/, { message: 'contactPhone must be a valid phone number' })
  contactPhone?: string;
}

export class PartnerQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Legal name, trade name or contact name (contains, 2+ chars) or GSTIN (prefix).', maxLength: 100 })
  @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: PARTNER_TYPES }) @IsOptional() @IsIn(PARTNER_TYPES)
  partnerType?: (typeof PARTNER_TYPES)[number];

  @ApiPropertyOptional({ enum: APPROVAL_STATUSES }) @IsOptional() @IsIn(APPROVAL_STATUSES)
  approvalStatus?: (typeof APPROVAL_STATUSES)[number];

  @ApiPropertyOptional({ enum: OPERATIONAL_STATUSES }) @IsOptional() @IsIn(OPERATIONAL_STATUSES)
  operationalStatus?: (typeof OPERATIONAL_STATUSES)[number];

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00Z' }) @IsOptional() @IsISO8601({ strict: true })
  createdFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59Z' }) @IsOptional() @IsISO8601({ strict: true })
  createdTo?: string;

  @ApiPropertyOptional({ enum: PARTNER_SORT, default: 'createdAt' }) @IsOptional() @IsIn(PARTNER_SORT)
  sortBy?: (typeof PARTNER_SORT)[number];

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' }) @IsOptional() @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class PartnerStatusActionDto {
  @ApiPropertyOptional({ minLength: 5, maxLength: 500, description: 'Mandatory for reject, deactivate, suspend and reinstate.', example: 'Documents could not be verified' })
  @IsOptional() @CleanText() @IsString() @MinLength(5) @MaxLength(500)
  reason?: string;
}

// ───────────── responses ─────────────
export class PartnerListItemDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: PARTNER_TYPES }) partnerType: string;
  @ApiProperty() legalName: string;
  @ApiProperty({ nullable: true }) tradeName: string | null;
  @ApiProperty({ nullable: true }) gstin: string | null;
  @ApiProperty() contactName: string;
  @ApiProperty({ nullable: true, description: 'Masked in lists (first letter and domain).', example: 'o***@example.test' }) contactEmail: string | null;
  @ApiProperty({ description: 'Masked in lists.', example: '+91******00' }) contactPhone: string;
  @ApiProperty({ enum: APPROVAL_STATUSES }) approvalStatus: string;
  @ApiProperty({ enum: OPERATIONAL_STATUSES }) operationalStatus: string;
  @ApiProperty({ nullable: true, description: 'PAN is never returned in full; only a masked tail when one exists.', example: '******234F' }) panMasked: string | null;
  @ApiProperty() createdAt: string;
}

export class PartnerDetailDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: PARTNER_TYPES }) partnerType: string;
  @ApiProperty() legalName: string;
  @ApiProperty({ nullable: true }) tradeName: string | null;
  @ApiProperty({ nullable: true }) gstin: string | null;
  @ApiProperty() contactName: string;
  @ApiProperty({ nullable: true, description: 'Full value (detail view only; the view is audited).' }) contactEmail: string | null;
  @ApiProperty({ description: 'Full value (detail view only; the view is audited).' }) contactPhone: string;
  @ApiProperty({ enum: APPROVAL_STATUSES }) approvalStatus: string;
  @ApiProperty({ enum: OPERATIONAL_STATUSES }) operationalStatus: string;
  @ApiProperty({ nullable: true, description: 'PAN is never returned in full; only a masked tail when one exists.', example: '******234F' }) panMasked: string | null;
  @ApiProperty({ nullable: true }) approvedBy: string | null;
  @ApiProperty({ nullable: true }) approvedAt: string | null;
  @ApiProperty({ description: 'Read-only. Partner self-service is not available in this release.' }) selfServiceEnabled: boolean;
  @ApiProperty({ enum: ['approve', 'reject', 'suspend', 'reinstate', 'activate', 'deactivate'], isArray: true, description: 'Status actions allowed from the current state.' }) allowedActions: string[];
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
}

export class PartnerListDto {
  @ApiProperty({ type: [PartnerListItemDto] }) items: PartnerListItemDto[];
  @ApiProperty() pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}

export class PartnerStatusResultDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: APPROVAL_STATUSES }) approvalStatus: string;
  @ApiProperty({ enum: OPERATIONAL_STATUSES }) operationalStatus: string;
  @ApiProperty({ isArray: true, type: String }) allowedActions: string[];
}

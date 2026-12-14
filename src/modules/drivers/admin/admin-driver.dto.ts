import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { CleanText } from '../../customers/dto/transforms';

export const DRIVER_APPROVALS = ['pending_documents', 'under_review', 'approved', 'changes_requested', 'suspended', 'rejected'] as const;
export const DRIVER_ELIGIBILITIES = ['ineligible', 'eligible'] as const;
export const DRIVER_AVAILABILITIES = ['offline', 'online'] as const;
export const DRIVER_SORT = ['createdAt', 'displayName', 'approvalStatus', 'licenceValidUntil'] as const;

export class DriverQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Display name contains (2+ characters). There is deliberately no free-text search on licence or document numbers.', maxLength: 100 })
  @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(100) q?: string;
  @ApiPropertyOptional({ enum: DRIVER_APPROVALS }) @IsOptional() @IsIn(DRIVER_APPROVALS) approvalStatus?: (typeof DRIVER_APPROVALS)[number];
  @ApiPropertyOptional({ enum: DRIVER_ELIGIBILITIES, description: 'Stored eligibility (a cache of the evaluation; the detail view evaluates live).' }) @IsOptional() @IsIn(DRIVER_ELIGIBILITIES) eligibilityStatus?: (typeof DRIVER_ELIGIBILITIES)[number];
  @ApiPropertyOptional({ enum: DRIVER_AVAILABILITIES }) @IsOptional() @IsIn(DRIVER_AVAILABILITIES) availabilityStatus?: (typeof DRIVER_AVAILABILITIES)[number];
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() partnerId?: string;
  @ApiPropertyOptional({ enum: ['partner', 'platform'], description: 'Only partner-attached or only platform drivers.' }) @IsOptional() @IsIn(['partner', 'platform']) ownership?: 'partner' | 'platform';
  @ApiPropertyOptional({ enum: ['compliant', 'noncompliant'], description: 'Document compliance evaluated now by the shared database function.' }) @IsOptional() @IsIn(['compliant', 'noncompliant']) documents?: 'compliant' | 'noncompliant';
  @ApiPropertyOptional({ enum: DRIVER_SORT, default: 'createdAt' }) @IsOptional() @IsIn(DRIVER_SORT) sortBy?: (typeof DRIVER_SORT)[number];
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' }) @IsOptional() @IsIn(['asc', 'desc']) sortOrder?: 'asc' | 'desc';
}

export class DriverDecisionDto {
  @ApiPropertyOptional({ minLength: 5, maxLength: 500, description: 'Mandatory for reject, request-changes, suspend and reinstate. Shown to the driver for request-changes and reject.', example: 'Licence photo is not legible' })
  @IsOptional() @CleanText() @IsString() @MinLength(5) @MaxLength(500) reason?: string;
}

export class SetDriverPartnerDto {
  @ApiProperty({ format: 'uuid', nullable: true, description: 'The fleet partner the driver works for, or null for a platform driver. Refused while the driver has live or standing commitments.' })
  @ValidateIf((_o, v) => v !== null) @IsUUID() fleetPartnerId: string | null;
}

export class LicenceLookupDto {
  @ApiProperty({ example: 'KA0120200012345', description: 'Exact licence number. Matched by the keyed blind index; the number is not stored or logged by the lookup.' })
  @IsString() @MinLength(8) @MaxLength(60) licenceNumber: string;
}

export class DriverLicenceSummaryDto {
  @ApiProperty() present: boolean;
  @ApiProperty({ nullable: true, example: '********2345' }) numberMasked: string | null;
  @ApiProperty({ nullable: true }) licenceClass: string | null;
  @ApiProperty({ nullable: true }) issuedOn: string | null;
  @ApiProperty({ nullable: true }) validUntil: string | null;
  @ApiProperty() expired: boolean;
}

export class DriverListItemDto {
  @ApiProperty() id: string;
  @ApiProperty() userId: string;
  @ApiProperty({ nullable: true }) displayName: string | null;
  @ApiProperty({ enum: DRIVER_APPROVALS }) approvalStatus: string;
  @ApiProperty({ enum: DRIVER_ELIGIBILITIES }) eligibilityStatus: string;
  @ApiProperty({ nullable: true }) eligibilityReason: string | null;
  @ApiProperty({ enum: DRIVER_AVAILABILITIES }) availabilityStatus: string;
  @ApiProperty({ nullable: true, format: 'uuid' }) partnerId: string | null;
  @ApiProperty({ nullable: true }) partnerName: string | null;
  @ApiProperty({ nullable: true }) licenceValidUntil: string | null;
  @ApiProperty() createdAt: string;
}

export class DriverListDto {
  @ApiProperty({ type: [DriverListItemDto] }) items: DriverListItemDto[];
  @ApiProperty() pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}

export class DriverDocumentSummaryDto {
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty() required: boolean;
  @ApiProperty({ nullable: true }) latestStatus: string | null;
  @ApiProperty({ nullable: true }) expiresOn: string | null;
}

export class DriverEvaluationDto {
  @ApiProperty() eligible: boolean;
  @ApiProperty({ type: [String], example: ['DRIVER_NOT_APPROVED', 'DOCUMENTS_NONCOMPLIANT'], description: 'Stable codes; empty means eligible. Evaluated live by fn_driver_eligibility_blockers.' }) blockers: string[];
  @ApiProperty({ type: [String] }) documentGaps: string[];
  @ApiProperty({ example: '2026-12-13' }) evaluatedOn: string;
}

export class DriverCommitmentsDto {
  @ApiProperty({ description: 'Offered or accepted booking assignments that have not ended. Reported, never cancelled, by any eligibility or status change.' }) liveBookingAssignments: number;
  @ApiProperty({ description: 'Active standing driver-vehicle assignments.' }) standingVehicleAssignments: number;
}

export class DriverDetailDto extends DriverListItemDto {
  @ApiProperty({ enum: ['pending', 'active', 'suspended', 'disabled', 'contact_required', 'deleted'] }) accountStatus: string;
  @ApiProperty({ type: DriverLicenceSummaryDto }) licence: DriverLicenceSummaryDto;
  @ApiProperty({ type: DriverEvaluationDto }) evaluation: DriverEvaluationDto;
  @ApiProperty({ type: [DriverDocumentSummaryDto] }) documents: DriverDocumentSummaryDto[];
  @ApiProperty({ type: DriverCommitmentsDto }) commitments: DriverCommitmentsDto;
  @ApiProperty({ nullable: true }) approvedAt: string | null;
  @ApiProperty({ type: [String], enum: ['approve', 'reject', 'request_changes', 'suspend', 'reinstate'], description: 'Decisions possible from the current approval status.' }) allowedActions: string[];
}

export class DriverDecisionResultDto {
  @ApiProperty() id: string;
  @ApiProperty() previousApprovalStatus: string;
  @ApiProperty() approvalStatus: string;
  @ApiProperty() eligibilityStatus: string;
  @ApiProperty({ nullable: true }) eligibilityReason: string | null;
  @ApiProperty({ type: DriverCommitmentsDto, description: 'Commitments that remain in place (nothing was cancelled or reassigned).' }) commitments: DriverCommitmentsDto;
}

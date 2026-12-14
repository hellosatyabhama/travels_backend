import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { CleanText, ToBool } from '../../customers/dto/transforms';
import { GENERIC_TARGETS, VEHICLE_STATUSES } from '../vehicles/vehicle-rules';

export const VEHICLE_SORT = ['createdAt', 'registrationNumber', 'status', 'manufacturingYear'] as const;
const registration = () => Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase().replace(/[\s-]+/g, '') : value));

/**
 * Registration allow-list. `status` is never accepted (a vehicle starts as pending_approval); the partner link is set here
 * and is immutable afterwards (a transfer between owners is a separate, unapproved workflow).
 */
export class CreateVehicleDto {
  @ApiProperty({ example: 'KA01AB1234', description: 'Normalised to upper case without spaces or hyphens; 6-20 letters/digits. No state format is assumed.' })
  @registration() @IsString() @Matches(/^[A-Z0-9]{6,20}$/, { message: 'registrationNumber must be 6-20 letters or digits' })
  registrationNumber: string;

  @ApiProperty({ description: 'Must be an ACTIVE category.' }) @IsUUID()
  categoryId: string;

  @ApiPropertyOptional({ nullable: true, description: 'Owning fleet partner; omit for a platform-owned vehicle. The partner must not be rejected or suspended.' }) @IsOptional() @IsUUID()
  partnerId?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID()
  serviceAreaId?: string | null;

  @ApiProperty({ example: 'ExampleMake', maxLength: 80 }) @CleanText() @IsString() @MinLength(1) @MaxLength(80)
  manufacturer: string;

  @ApiProperty({ example: 'ExampleModel', maxLength: 80 }) @CleanText() @IsString() @MinLength(1) @MaxLength(80)
  model: string;

  @ApiProperty({ example: 2022, minimum: 1990, maximum: 2100 }) @Type(() => Number) @IsInt() @Min(1990) @Max(2100)
  manufacturingYear: number;

  @ApiPropertyOptional({ maxLength: 40, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(40)
  color?: string | null;

  @ApiProperty({ example: 4, minimum: 1, maximum: 16, description: 'Passenger seats, excluding the driver or rider. Must lie within the category range (min..max passengers).' })
  @Type(() => Number) @IsInt() @Min(1) @Max(16)
  seatingCapacity: number;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50)
  largeLuggageCapacity?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 50 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50)
  smallLuggageCapacity?: number;

  @ApiPropertyOptional({ default: true, description: 'Not mandatory for two-wheelers.' }) @IsOptional() @IsBoolean()
  acAvailable?: boolean;
}

/** Partial update. Registration number, partner, status and photo are not editable here. Category changes are re-validated against seating. */
export class UpdateVehicleDto {
  @ApiPropertyOptional() @ValidateIf((_, v) => v !== undefined) @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID()
  serviceAreaId?: string | null;

  @ApiPropertyOptional({ maxLength: 80 }) @ValidateIf((_, v) => v !== undefined) @CleanText() @IsString() @MinLength(1) @MaxLength(80)
  manufacturer?: string;

  @ApiPropertyOptional({ maxLength: 80 }) @ValidateIf((_, v) => v !== undefined) @CleanText() @IsString() @MinLength(1) @MaxLength(80)
  model?: string;

  @ApiPropertyOptional({ minimum: 1990, maximum: 2100 }) @ValidateIf((_, v) => v !== undefined) @Type(() => Number) @IsInt() @Min(1990) @Max(2100)
  manufacturingYear?: number;

  @ApiPropertyOptional({ maxLength: 40, nullable: true }) @IsOptional() @CleanText() @IsString() @MaxLength(40)
  color?: string | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 16 }) @ValidateIf((_, v) => v !== undefined) @Type(() => Number) @IsInt() @Min(1) @Max(16)
  seatingCapacity?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 50 }) @ValidateIf((_, v) => v !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(50)
  largeLuggageCapacity?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 50 }) @ValidateIf((_, v) => v !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(50)
  smallLuggageCapacity?: number;

  @ApiPropertyOptional() @ValidateIf((_, v) => v !== undefined) @IsBoolean()
  acAvailable?: boolean;
}

export class VehicleStatusChangeDto {
  @ApiProperty({ enum: GENERIC_TARGETS, description: '`active` is reached only through POST /{id}/activate.' }) @IsIn(GENERIC_TARGETS)
  to: (typeof GENERIC_TARGETS)[number];

  @ApiProperty({ minLength: 5, maxLength: 500, description: 'Mandatory for every move on this endpoint.' }) @CleanText() @IsString() @MinLength(5) @MaxLength(500)
  reason: string;
}

export class VehicleActivationDto {
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @CleanText() @IsString() @MinLength(5) @MaxLength(500)
  reason?: string;
}

export class VehicleQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Registration number (normalised), manufacturer or model contains, 2+ chars.' }) @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: VEHICLE_STATUSES }) @IsOptional() @IsIn(VEHICLE_STATUSES)
  status?: (typeof VEHICLE_STATUSES)[number];

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'Vehicles of one partner.' }) @IsOptional() @IsUUID()
  partnerId?: string;

  @ApiPropertyOptional({ description: 'true: platform-owned only; false: partner-owned only.' }) @IsOptional() @ToBool() @IsBoolean()
  platformOwned?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  serviceAreaId?: string;

  @ApiPropertyOptional({ enum: VEHICLE_SORT, default: 'createdAt' }) @IsOptional() @IsIn(VEHICLE_SORT)
  sortBy?: (typeof VEHICLE_SORT)[number];

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' }) @IsOptional() @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

class VehicleCategoryRefDto {
  @ApiProperty() id: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty() vehicleClass: string;
  @ApiProperty() status: string;
  @ApiProperty() operatingEligibility: string;
  @ApiProperty({ nullable: true }) minPassengerCapacity: number | null;
  @ApiProperty() passengerCapacity: number;
}

export class VehicleListItemDto {
  @ApiProperty() id: string;
  @ApiProperty() registrationNumber: string;
  @ApiProperty({ nullable: true }) partnerId: string | null;
  @ApiProperty() categoryId: string;
  @ApiProperty() categoryCode: string;
  @ApiProperty({ nullable: true }) serviceAreaId: string | null;
  @ApiProperty() manufacturer: string;
  @ApiProperty() model: string;
  @ApiProperty() manufacturingYear: number;
  @ApiProperty() seatingCapacity: number;
  @ApiProperty({ enum: VEHICLE_STATUSES }) status: string;
  @ApiProperty() createdAt: string;
}

export class VehicleDetailDto extends VehicleListItemDto {
  @ApiProperty({ nullable: true }) color: string | null;
  @ApiProperty() largeLuggageCapacity: number;
  @ApiProperty() smallLuggageCapacity: number;
  @ApiProperty() acAvailable: boolean;
  @ApiProperty({ nullable: true, description: 'Partner legal name, when partner-owned.' }) partnerName: string | null;
  @ApiProperty({ type: VehicleCategoryRefDto }) category: VehicleCategoryRefDto;
  @ApiProperty({ type: [String], description: 'Status moves allowed from the current status (`active` via the activation endpoint).' }) allowedMoves: string[];
  @ApiProperty({ type: [String], description: 'Codes of required document types that are not compliant (what blocks activation). Empty when compliant.' }) missingDocuments: string[];
  @ApiProperty({ description: 'May the vehicle be offered to customers / receive new assignments? Stronger than activation: needs an active vehicle, an active AND commercially eligible category, an operational partner and compliant documents.' }) commercialEligibility: { eligible: boolean; blockers: string[] };
  @ApiProperty() commitments: { futureBookingAssignments: number; activeStandingAssignments: number };
  @ApiProperty() updatedAt: string;
}

export class VehicleListDto {
  @ApiProperty({ type: [VehicleListItemDto] }) items: VehicleListItemDto[];
  @ApiProperty() pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}

export class VehicleStatusResultDto {
  @ApiProperty() id: string;
  @ApiProperty({ nullable: true }) from: string | null;
  @ApiProperty() to: string;
  @ApiProperty({ description: 'Commitments that existed at the time (nothing is cancelled automatically; review them in operations).' }) commitments: { futureBookingAssignments: number; activeStandingAssignments: number };
}

export class VehicleStatusHistoryItemDto {
  @ApiProperty() id: string;
  @ApiProperty({ nullable: true }) fromStatus: string | null;
  @ApiProperty() toStatus: string;
  @ApiProperty({ nullable: true }) reason: string | null;
  @ApiProperty({ nullable: true }) changedBy: string | null;
  @ApiProperty() occurredAt: string;
}

export class DocumentComplianceDto {
  @ApiProperty({ example: 'VEHICLE_RC' }) documentTypeCode: string;
  @ApiProperty() documentTypeName: string;
  @ApiProperty({ enum: ['required', 'optional'] }) requirement: string;
  @ApiProperty({ description: 'Whether this document type stops activation and new assignments.' }) blocking: boolean;
  @ApiProperty({ example: 'baseline', description: 'baseline (document type flags) or policy (an active approved requirement policy).' }) source: string;
  @ApiProperty({ nullable: true, format: 'uuid' }) policyId: string | null;
  @ApiProperty({ example: 'approved', description: 'missing, uploaded, scan_pending, scan_failed, infected, under_review, rejected, expired, expiring_soon or approved.' }) state: string;
  @ApiProperty({ description: 'Approved and not expired on the evaluation date.' }) compliant: boolean;
  @ApiProperty({ nullable: true, example: '2027-03-31' }) expiresOn: string | null;
}

export class EligibilityVerdictDto {
  @ApiProperty() eligible: boolean;
  @ApiProperty({ type: [String], example: ['DOCUMENTS_NONCOMPLIANT'] }) blockers: string[];
}

export class VehicleComplianceReportDto {
  @ApiProperty({ format: 'uuid' }) vehicleId: string;
  @ApiProperty({ example: '2027-01-15', description: 'Business-time-zone date the evaluation is for.' }) evaluatedOn: string;
  @ApiProperty({ type: [DocumentComplianceDto] }) documents: DocumentComplianceDto[];
  @ApiProperty({ type: [String], description: 'Codes of the required document types that are not compliant.' }) blockingDocumentCodes: string[];
  @ApiProperty({ type: EligibilityVerdictDto, description: 'May staff activate the vehicle (administrative, not commercial).' }) administrative: EligibilityVerdictDto;
  @ApiProperty({ type: EligibilityVerdictDto, description: 'May the vehicle be offered or receive new assignments (strictly stronger than administrative).' }) commercial: EligibilityVerdictDto;
}

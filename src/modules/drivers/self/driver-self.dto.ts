import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Driver-editable profile fields ONLY. Approval, eligibility, partner, availability and licence data have their own routes. */
export class UpdateDriverProfileDto {
  @ApiPropertyOptional({ example: 'Ravi Kumar', description: 'Display name (2-150 characters).' })
  @IsOptional() @IsString() @MinLength(2) @MaxLength(150) displayName?: string;
  @ApiPropertyOptional({ example: '1990-05-17', description: 'Date of birth (YYYY-MM-DD). Stored only; no age rule is enforced until the business approves one.' })
  @IsOptional() @Matches(DAY, { message: 'dateOfBirth must be YYYY-MM-DD' }) dateOfBirth?: string;
}

export class SubmitLicenceDto {
  @ApiProperty({ example: 'KA0120200012345', description: 'Licence number. Letters and digits (separators ignored), 8-40 characters. Stored encrypted; never returned in full.' })
  @IsString() @MinLength(8) @MaxLength(60) licenceNumber: string;
  @ApiProperty({ example: 'LMV', description: 'Licence class as printed on the licence (1-30 characters: letters, digits, space, comma, slash, hyphen).' })
  @IsString() @Matches(/^[A-Za-z0-9 ,/_-]{1,30}$/, { message: 'licenceClass contains unsupported characters' }) licenceClass: string;
  @ApiProperty({ example: '2020-03-01' }) @Matches(DAY, { message: 'issuedOn must be YYYY-MM-DD' }) issuedOn: string;
  @ApiProperty({ example: '2030-02-28' }) @Matches(DAY, { message: 'validUntil must be YYYY-MM-DD' }) validUntil: string;
}

export class DriverLicenceDto {
  @ApiProperty() present: boolean;
  @ApiProperty({ nullable: true, example: '********2345', description: 'Masked: only the last four characters, and only for numbers long enough to allow it.' }) numberMasked: string | null;
  @ApiProperty({ nullable: true, example: 'LMV' }) licenceClass: string | null;
  @ApiProperty({ nullable: true, example: '2020-03-01' }) issuedOn: string | null;
  @ApiProperty({ nullable: true, example: '2030-02-28' }) validUntil: string | null;
  @ApiProperty({ description: 'Derived from validUntil and today (Asia/Kolkata). Syntactic validity only: the licence is not verified with any authority.' }) expired: boolean;
}

export class OnboardingProgressDto {
  @ApiProperty({
    enum: ['incomplete_profile', 'missing_licence', 'missing_documents', 'documents_rejected', 'ready_to_submit', 'pending_review',
      'approved_ineligible', 'approved_eligible', 'suspended', 'rejected'],
    description: 'Derived navigation state. Computed from the stored approval, licence and document states; it is not a stored flag.',
  }) state: string;
  @ApiProperty() profileComplete: boolean;
  @ApiProperty() licenceComplete: boolean;
  @ApiProperty({ type: [String], example: ['DRIVER_IDENTITY'], description: 'Required document types with no submitted document.' }) missingDocuments: string[];
  @ApiProperty({ type: [String], description: 'Required document types whose newest document was rejected (resubmit).' }) rejectedDocuments: string[];
  @ApiProperty() canSubmit: boolean;
}

export class DriverMeDto {
  @ApiProperty() driverId: string;
  @ApiProperty({ nullable: true }) displayName: string | null;
  @ApiProperty({ nullable: true, example: '1990-05-17' }) dateOfBirth: string | null;
  @ApiProperty({ enum: ['pending_documents', 'under_review', 'approved', 'changes_requested', 'suspended', 'rejected'] }) approvalStatus: string;
  @ApiProperty({ enum: ['ineligible', 'eligible'], description: 'Operational eligibility. Independent of authentication: a signed-in driver is not necessarily eligible.' }) eligibilityStatus: string;
  @ApiProperty({ nullable: true, description: 'Safe reason code when ineligible.' }) eligibilityReason: string | null;
  @ApiProperty({ enum: ['offline', 'online'] }) availabilityStatus: string;
  @ApiProperty({ type: DriverLicenceDto }) licence: DriverLicenceDto;
  @ApiProperty({ type: OnboardingProgressDto }) onboarding: OnboardingProgressDto;
}

export class DriverDocumentRequirementDto {
  @ApiProperty({ example: 'DRIVER_LICENCE' }) code: string;
  @ApiProperty() name: string;
  @ApiProperty() required: boolean;
  @ApiProperty() requiresExpiry: boolean;
  @ApiProperty({ nullable: true, enum: ['uploaded', 'under_review', 'approved', 'rejected', 'expired', 'superseded'], description: 'Status of the newest document of this type, if any.' }) latestStatus: string | null;
  @ApiProperty({ nullable: true }) latestRejectionReason: string | null;
}

/** Driver view of a document: review outcome and reasons, no scan internals, no file hash, no storage path. */
export class DriverDocumentDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'DRIVER_LICENCE' }) documentType: string;
  @ApiProperty({ enum: ['uploaded', 'under_review', 'approved', 'rejected', 'expired', 'superseded'] }) status: string;
  @ApiProperty({ nullable: true }) issuedOn: string | null;
  @ApiProperty({ nullable: true }) expiresOn: string | null;
  @ApiProperty({ nullable: true, description: 'Why the document was rejected, when it was.' }) rejectionReason: string | null;
  @ApiProperty({ description: 'True while the upload is still being checked automatically (nothing for the driver to do).' }) checking: boolean;
  @ApiProperty() uploadedAt: string;
}

export class DriverVehicleDto {
  @ApiProperty({ format: 'uuid' }) vehicleId: string;
  @ApiProperty({ example: 'KA01AB1234' }) registrationNumber: string;
  @ApiProperty({ nullable: true, example: 'Fictional Make' }) manufacturer: string | null;
  @ApiProperty({ nullable: true, example: 'Fictional Model' }) model: string | null;
  @ApiProperty({ example: 'Sedan', description: 'Category display name.' }) categoryName: string;
  @ApiProperty({ example: 4, description: 'Passenger seats, excluding the driver.' }) seatingCapacity: number;
  @ApiProperty({ format: 'date-time' }) assignedSince: string;
  @ApiProperty({ description: 'False when the vehicle is not currently eligible for NEW assignments (for example a document expired). An existing assignment stays visible.' }) currentlyAssignable: boolean;
}
export class DriverVehicleResponseDto {
  @ApiProperty({ type: DriverVehicleDto, nullable: true, description: 'null when no vehicle is assigned.' }) vehicle: DriverVehicleDto | null;
}

export class DriverDocumentListDto {
  @ApiProperty({ type: [DriverDocumentDto] }) items: DriverDocumentDto[];
}

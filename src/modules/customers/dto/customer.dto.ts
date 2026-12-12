import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { CUSTOMER_LIMITS } from '../customer.constants';
import { CleanText, E164, IsPastDate, IsTimeZone, ToBool } from './transforms';

export const TRIP_TYPES = ['one_way', 'round_trip', 'hourly_rental', 'multi_day', 'airport_transfer'] as const;
export const ADDRESS_LABELS = ['home', 'work', 'airport', 'hotel', 'custom'] as const;
/** Optional but never null: absent means "unchanged"; null is rejected by the type validators. */
const NotNull = () => ValidateIf((_, v) => v !== undefined);
const PHONE_MSG = 'must be a valid mobile number (E.164, e.g. +919876543210)';
const E164_RE = /^\+[1-9][0-9]{7,14}$/;

// ───────────── profile ─────────────
export class ProfilePictureRefDto {
  @ApiProperty() available: boolean;
  @ApiPropertyOptional({ example: 'image/jpeg' }) contentType?: string;
  @ApiPropertyOptional() sizeBytes?: number;
  @ApiPropertyOptional() updatedAt?: string;
  @ApiPropertyOptional({ example: '/v1/me/profile-picture', description: 'Authenticated download route. No storage path or public URL is ever exposed.' }) downloadPath?: string;
}

export class CustomerProfileDto {
  @ApiProperty({ format: 'uuid' }) customerId: string;
  @ApiProperty({ format: 'uuid' }) userId: string;
  @ApiProperty({ nullable: true, example: 'Asha Verma' }) displayName: string | null;
  @ApiProperty({ nullable: true, example: 'asha.verma@example.test' }) email: string | null;
  @ApiProperty() emailVerified: boolean;
  @ApiProperty({ nullable: true, example: '+919876543210' }) mobile: string | null;
  @ApiProperty({ description: 'false = a claim only; never proof of ownership.' }) mobileVerified: boolean;
  @ApiProperty({ enum: ['active', 'suspended', 'disabled', 'pending', 'contact_required', 'deleted'], description: 'Account status (owned by the users module).' }) accountStatus: string;
  @ApiProperty({ enum: ['active', 'restricted', 'closed'] }) profileStatus: string;
  @ApiProperty({ nullable: true, example: '1990-04-21' }) dateOfBirth: string | null;
  @ApiProperty({ nullable: true }) alternateContactName: string | null;
  @ApiProperty({ nullable: true }) alternateContactPhone: string | null;
  @ApiProperty({ example: 'Asia/Kolkata' }) timezone: string;
  @ApiProperty({ type: ProfilePictureRefDto }) profilePicture: ProfilePictureRefDto;
  @ApiProperty({ example: 'en' }) language: string;
  @ApiProperty({ nullable: true, enum: TRIP_TYPES }) defaultTripType: string | null;
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
}

/** Only these fields are customer-editable. Contact details (email, mobile) change through the identity workflows. */
export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Asha Verma', minLength: 1, maxLength: 150 })
  @NotNull() @CleanText() @IsString() @Length(1, 150)
  displayName?: string;

  @ApiPropertyOptional({ example: '1990-04-21', nullable: true, description: 'YYYY-MM-DD, in the past. null clears it.' })
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsPastDate(CUSTOMER_LIMITS.maxAgeYears)
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ example: 'Ravi Verma', nullable: true })
  @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 150)
  alternateContactName?: string | null;

  @ApiPropertyOptional({ example: '+919876543211', nullable: true })
  @IsOptional() @E164() @ValidateIf((_, v) => v !== null) @Matches(E164_RE, { message: `alternateContactPhone ${PHONE_MSG}` })
  alternateContactPhone?: string | null;

  @ApiPropertyOptional({ example: 'Asia/Kolkata' })
  @NotNull() @IsTimeZone()
  timezone?: string;
}

// ───────────── addresses ─────────────
export class AddressDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ADDRESS_LABELS }) label: string;
  @ApiProperty({ nullable: true }) customLabel: string | null;
  @ApiProperty({ example: '12 MG Road' }) line1: string;
  @ApiProperty({ nullable: true }) line2: string | null;
  @ApiProperty({ nullable: true }) landmark: string | null;
  @ApiProperty({ example: 'Bengaluru' }) city: string;
  @ApiProperty({ nullable: true }) stateName: string | null;
  @ApiProperty({ nullable: true, example: '560001' }) postalCode: string | null;
  @ApiProperty({ example: 'IN' }) countryCode: string;
  @ApiProperty({ example: 12.9716 }) latitude: number;
  @ApiProperty({ example: 77.5946 }) longitude: number;
  @ApiProperty({ example: false, description: 'Coordinates are client supplied. No external geocoder has verified them.' }) coordinatesVerified: boolean;
  @ApiProperty({ nullable: true }) contactName: string | null;
  @ApiProperty({ nullable: true }) contactPhone: string | null;
  @ApiProperty() isDefault: boolean;
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
}

class AddressFieldsDto {
  @ApiPropertyOptional({ maxLength: 60, description: 'Required when label is custom.' })
  @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 60)
  customLabel?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 200)
  line2?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 200)
  landmark?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 100)
  stateName?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '560001' })
  @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/, { message: 'postalCode must be 3-12 letters, digits, spaces or hyphens' })
  postalCode?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 150)
  contactName?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '+919876543210' })
  @IsOptional() @E164() @ValidateIf((_, v) => v !== null) @Matches(E164_RE, { message: `contactPhone ${PHONE_MSG}` })
  contactPhone?: string | null;
}

export class CreateAddressDto extends AddressFieldsDto {
  @ApiProperty({ enum: ADDRESS_LABELS }) @IsIn(ADDRESS_LABELS as unknown as string[])
  label: (typeof ADDRESS_LABELS)[number];

  @ApiProperty({ example: '12 MG Road' }) @CleanText() @IsString() @IsNotEmpty() @Length(1, 200)
  line1: string;

  @ApiProperty({ example: 'Bengaluru' }) @CleanText() @IsString() @IsNotEmpty() @Length(1, 100)
  city: string;

  @ApiPropertyOptional({ example: 'IN', default: 'IN', description: 'ISO 3166-1 alpha-2, upper case.' })
  @NotNull() @Matches(/^[A-Z]{2}$/, { message: 'countryCode must be an upper-case ISO 3166-1 alpha-2 code' })
  countryCode?: string;

  @ApiProperty({ example: 12.9716, minimum: -90, maximum: 90 }) @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-90) @Max(90)
  latitude: number;

  @ApiProperty({ example: 77.5946, minimum: -180, maximum: 180 }) @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-180) @Max(180)
  longitude: number;

  @ApiPropertyOptional({ description: 'Make this the default address. The first address is always the default.' })
  @IsOptional() @IsBoolean()
  isDefault?: boolean;
}

export class UpdateAddressDto extends AddressFieldsDto {
  @ApiPropertyOptional({ enum: ADDRESS_LABELS }) @NotNull() @IsIn(ADDRESS_LABELS as unknown as string[])
  label?: (typeof ADDRESS_LABELS)[number];

  @ApiPropertyOptional() @NotNull() @CleanText() @IsString() @Length(1, 200)
  line1?: string;

  @ApiPropertyOptional() @NotNull() @CleanText() @IsString() @Length(1, 100)
  city?: string;

  @ApiPropertyOptional() @NotNull() @Matches(/^[A-Z]{2}$/, { message: 'countryCode must be an upper-case ISO 3166-1 alpha-2 code' })
  countryCode?: string;

  @ApiPropertyOptional({ minimum: -90, maximum: 90, description: 'Send together with longitude.' }) @NotNull() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-90) @Max(90)
  latitude?: number;

  @ApiPropertyOptional({ minimum: -180, maximum: 180, description: 'Send together with latitude.' }) @NotNull() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(-180) @Max(180)
  longitude?: number;
}

// ───────────── preferences & privacy ─────────────
export class PreferencesDto {
  @ApiProperty({ example: 'en' }) language: string;
  @ApiProperty({ nullable: true, enum: TRIP_TYPES, description: 'A preference only. It guarantees neither availability nor price.' }) defaultTripType: string | null;
}

export class UpdatePreferencesDto {
  @ApiPropertyOptional({ example: 'en', description: 'BCP-47 style: en, hi, en-IN.' })
  @NotNull() @Matches(/^[a-z]{2}(-[A-Z]{2})?$/, { message: 'language must look like "en" or "en-IN"' })
  language?: string;

  @ApiPropertyOptional({ nullable: true, enum: TRIP_TYPES })
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(TRIP_TYPES as unknown as string[])
  defaultTripType?: (typeof TRIP_TYPES)[number] | null;
}

export class PrivacyDto {
  @ApiProperty({ description: 'Optional marketing communications. Off until the customer grants the marketing consent document.' }) marketingOptIn: boolean;
  @ApiProperty() analyticsOptIn: boolean;
  @ApiProperty() locationSharingOptIn: boolean;
  @ApiProperty({ example: 'Transactional and security messages (receipts, booking updates, sign-in alerts) are not affected by these settings.' }) transactionalMessagesNote: string;
}

export class UpdatePrivacyDto {
  @ApiPropertyOptional({ enum: [false], description: 'Only false is accepted here (withdrawal). Opting in requires granting the marketing consent document via POST /me/consents.' })
  @NotNull() @IsBoolean()
  marketingOptIn?: boolean;

  @ApiPropertyOptional() @NotNull() @IsBoolean()
  analyticsOptIn?: boolean;

  @ApiPropertyOptional() @NotNull() @IsBoolean()
  locationSharingOptIn?: boolean;
}

// ───────────── emergency contacts ─────────────
export class EmergencyContactDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Ravi Verma' }) fullName: string;
  @ApiProperty({ nullable: true, example: 'Brother' }) relationship: string | null;
  @ApiProperty({ example: '+919876543211' }) phone: string;
  @ApiProperty() isPrimary: boolean;
  @ApiProperty({ example: false, description: 'Contacts are never verified and never notified automatically in this phase.' }) verified: boolean;
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
}

export class CreateEmergencyContactDto {
  @ApiProperty({ example: 'Ravi Verma' }) @CleanText() @IsString() @IsNotEmpty() @Length(1, 150)
  fullName: string;

  @ApiPropertyOptional({ example: 'Brother', nullable: true }) @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 60)
  relationship?: string | null;

  @ApiProperty({ example: '+919876543211' }) @E164() @Matches(E164_RE, { message: `phone ${PHONE_MSG}` })
  phone: string;

  @ApiPropertyOptional({ description: 'The first contact is always primary.' }) @NotNull() @IsBoolean()
  isPrimary?: boolean;
}

export class UpdateEmergencyContactDto {
  @ApiPropertyOptional() @NotNull() @CleanText() @IsString() @Length(1, 150)
  fullName?: string;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @CleanText() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 60)
  relationship?: string | null;

  @ApiPropertyOptional() @NotNull() @E164() @Matches(E164_RE, { message: `phone ${PHONE_MSG}` })
  phone?: string;

  @ApiPropertyOptional({ enum: [true], description: 'Only true is accepted: promote this contact. A primary contact is replaced by promoting another.' }) @NotNull() @IsBoolean()
  isPrimary?: boolean;
}

// ───────────── consent & legal ─────────────
export class LegalDocumentSummaryDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ['terms_and_conditions', 'privacy_policy', 'cancellation_refund_policy', 'marketing_consent', 'location_consent', 'driver_agreement'] }) docType: string;
  @ApiProperty({ example: '1.0' }) version: string;
  @ApiProperty({ example: 'en' }) language: string;
  @ApiProperty() title: string;
  @ApiProperty() effectiveFrom: string;
  @ApiProperty({ nullable: true }) contentSha256: string | null;
}

export class LegalDocumentDto extends LegalDocumentSummaryDto {
  @ApiProperty({ description: 'Published text exactly as stored. Never generated by the API.' }) content: string;
}

export class LegalDocumentListDto {
  @ApiProperty({ type: [LegalDocumentSummaryDto] }) items: LegalDocumentSummaryDto[];
  @ApiProperty({ type: [String], description: 'Customer-facing document types that have no published version yet (configuration required).' }) missingTypes: string[];
}

export class ConsentDto {
  @ApiProperty({ format: 'uuid', description: 'Latest consent record for this document. Use it to withdraw.' }) consentId: string;
  @ApiProperty({ format: 'uuid' }) documentId: string;
  @ApiProperty() docType: string;
  @ApiProperty() version: string;
  @ApiProperty() language: string;
  @ApiProperty() title: string;
  @ApiProperty({ enum: ['granted', 'withdrawn'] }) state: string;
  @ApiProperty({ description: 'mandatory documents are accepted, never withdrawn' }) mandatory: boolean;
  @ApiProperty({ description: 'A newer published version exists; the customer should review and accept it.' }) superseded: boolean;
  @ApiProperty() recordedAt: string;
}

export class ConsentListDto {
  @ApiProperty({ type: [ConsentDto]}) items: ConsentDto[];
  @ApiProperty({ type: [LegalDocumentSummaryDto], description: 'Currently published documents the customer has not granted (not accepted is never treated as consent).' }) pending: LegalDocumentSummaryDto[];
}

export class GrantConsentDto {
  @ApiProperty({ format: 'uuid', description: 'A currently published OPTIONAL consent document (marketing_consent, location_consent).' }) @IsUUID()
  legalDocumentId: string;
}

export class AcceptLegalDto {
  @ApiProperty({ format: 'uuid', description: 'A currently published terms, privacy or cancellation/refund document version.' }) @IsUUID()
  legalDocumentId: string;
}

// ───────────── lifecycle ─────────────
export class DeactivateDto {
  @ApiProperty({ example: 'DEACTIVATE', description: 'Must be exactly DEACTIVATE.' }) @IsIn(['DEACTIVATE'], { message: 'confirmation must be DEACTIVATE' })
  confirmation: 'DEACTIVATE';

  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @CleanText() @IsString() @MaxLength(500)
  reason?: string;
}

export class DeactivationResultDto {
  @ApiProperty({ example: 'deactivated' }) status: 'deactivated';
  @ApiProperty() alreadyDeactivated: boolean;
  @ApiProperty({ example: 'Your account has been deactivated and all sessions were signed out. Contact support to reactivate it.' }) message: string;
}

export class DeletionRequestDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ['requested', 'scheduled', 'completed', 'rejected', 'cancelled'] }) status: string;
  @ApiProperty() requestedAt: string;
  @ApiProperty({ example: 'A request was recorded. No data is erased automatically: erasure follows legal retention rules that staff must review.' }) note: string;
}

export class CreateDeletionRequestDto {
  @ApiProperty({ example: 'DELETE', description: 'Must be exactly DELETE.' }) @IsIn(['DELETE'], { message: 'confirmation must be DELETE' })
  confirmation: 'DELETE';

  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @CleanText() @IsString() @MaxLength(500)
  reason?: string;
}

// ───────────── administration ─────────────
export class AdminCustomerQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Name (3+ chars, contains), email (prefix) or mobile (exact, normalised).', maxLength: 100 })
  @IsOptional() @CleanText() @IsString() @MinLength(3) @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ['active', 'suspended', 'disabled', 'pending', 'contact_required'] })
  @IsOptional() @IsIn(['active', 'suspended', 'disabled', 'pending', 'contact_required'])
  status?: string;

  @ApiPropertyOptional() @IsOptional() @ToBool() @IsBoolean()
  emailVerified?: boolean;

  @ApiPropertyOptional() @IsOptional() @ToBool() @IsBoolean()
  mobileVerified?: boolean;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00Z' }) @IsOptional() @IsISO8601({ strict: true })
  createdFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59Z' }) @IsOptional() @IsISO8601({ strict: true })
  createdTo?: string;

  @ApiPropertyOptional({ enum: ['createdAt', 'displayName', 'status', 'lastLoginAt'], default: 'createdAt' })
  @IsOptional() @IsIn(['createdAt', 'displayName', 'status', 'lastLoginAt'])
  sortBy?: 'createdAt' | 'displayName' | 'status' | 'lastLoginAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional() @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class AdminCustomerListItemDto {
  @ApiProperty({ format: 'uuid' }) customerId: string;
  @ApiProperty({ nullable: true }) displayName: string | null;
  @ApiProperty({ nullable: true, example: 'a***@example.test', description: 'Masked in lists. Full value only on the detail endpoint (audited).' }) email: string | null;
  @ApiProperty({ nullable: true, example: '+91******10' }) mobile: string | null;
  @ApiProperty() emailVerified: boolean;
  @ApiProperty() mobileVerified: boolean;
  @ApiProperty() accountStatus: string;
  @ApiProperty() profileStatus: string;
  @ApiProperty({ nullable: true }) lastLoginAt: string | null;
  @ApiProperty() createdAt: string;
}

export class PaginationMetaDto {
  @ApiProperty() page: number; @ApiProperty() limit: number; @ApiProperty() total: number; @ApiProperty() totalPages: number;
  @ApiProperty() hasNextPage: boolean; @ApiProperty() hasPreviousPage: boolean;
}

export class AdminCustomerListDto {
  @ApiProperty({ type: [AdminCustomerListItemDto] }) items: AdminCustomerListItemDto[];
  @ApiProperty({ type: PaginationMetaDto }) pagination: PaginationMetaDto;
}

export class StatusHistoryDto {
  @ApiProperty({ nullable: true }) from: string | null;
  @ApiProperty() to: string;
  @ApiProperty({ nullable: true }) reason: string | null;
  @ApiProperty({ nullable: true, format: 'uuid' }) changedBy: string | null;
  @ApiProperty() occurredAt: string;
}

export class AdminCustomerDetailDto extends AdminCustomerListItemDto {
  @ApiProperty({ format: 'uuid' }) userId: string;
  @ApiProperty() marketingOptIn: boolean;
  @ApiProperty() hasProfilePicture: boolean;
  @ApiProperty() savedAddressCount: number;
  @ApiProperty() deletionRequested: boolean;
  @ApiProperty({ type: [StatusHistoryDto] }) statusHistory: StatusHistoryDto[];
}

export class AdminStatusDto {
  @ApiProperty({ enum: ['active', 'suspended', 'disabled'] }) @IsIn(['active', 'suspended', 'disabled'])
  status: 'active' | 'suspended' | 'disabled';

  @ApiProperty({ minLength: 5, maxLength: 500, example: 'Repeated chargebacks under review (case 4821).' }) @CleanText() @IsString() @MinLength(5) @MaxLength(500)
  reason: string;
}

export class AdminStatusResultDto {
  @ApiProperty({ format: 'uuid' }) customerId: string;
  @ApiProperty() previousStatus: string;
  @ApiProperty() status: string;
  @ApiProperty() changed: boolean;
  @ApiProperty({ description: 'Sessions revoked because the new status blocks sign-in.' }) sessionsRevoked: number;
}

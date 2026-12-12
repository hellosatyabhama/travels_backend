import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class MfaRequiredDto {
  @ApiProperty({ example: 'mfa_required' }) status: 'mfa_required';
  @ApiProperty({ description: 'Restricted token. Only valid at POST /auth/mfa/challenge/verify; authorises nothing else.' }) challengeToken: string;
  @ApiProperty({ example: 300 }) challengeExpiresIn: number;
}

export class MfaEnrollmentRequiredDto {
  @ApiProperty({ example: 'mfa_enrollment_required' }) status: 'mfa_enrollment_required';
  @ApiProperty({ description: 'Restricted token. Only valid at POST /auth/mfa/totp/setup and /confirm.' }) enrollmentToken: string;
  @ApiProperty({ example: 900 }) enrollmentExpiresIn: number;
}

export class SessionDto {
  @ApiProperty() id: string;
  @ApiProperty({ nullable: true }) deviceId: string | null;
  @ApiProperty({ nullable: true }) deviceName: string | null;
  @ApiProperty({ enum: ['android', 'ios', 'web', 'other'] }) platform: string;
  @ApiProperty() authMethod: string;
  @ApiProperty({ nullable: true }) ipAddress: string | null;
  @ApiProperty() mfaVerified: boolean;
  @ApiProperty() createdAt: string;
  @ApiProperty() lastActivityAt: string;
  @ApiProperty() expiresAt: string;
  @ApiProperty({ nullable: true }) revokedAt: string | null;
  @ApiProperty({ nullable: true }) revokedReason: string | null;
  @ApiProperty() current: boolean;
}

export class TotpSetupDto {
  @ApiProperty({ description: 'Base32 secret. Returned ONCE; never retrievable again.' }) secret: string;
  @ApiProperty({ example: 'otpauth://totp/SB%20Travels:admin%40example.com?secret=...' }) otpauthUri: string;
  @ApiProperty({ description: 'PNG data URL of the enrolment QR code.' }) qrCodeDataUrl: string;
  @ApiProperty() expiresAt: string;
  @ApiProperty({ example: 6 }) digits: number;
  @ApiProperty({ example: 30 }) periodSeconds: number;
}

export class MfaStatusDto {
  @ApiProperty() enrolled: boolean;
  @ApiProperty({ enum: ['not_enrolled', 'pending', 'enabled', 'disabled'] }) status: string;
  @ApiProperty({ nullable: true }) verifiedAt: string | null;
  @ApiProperty() recoveryCodesRemaining: number;
  @ApiProperty() requiredForAccount: boolean;
}

export class RecoveryCodesDto {
  @ApiProperty({ type: [String], description: 'Shown once. Only hashes are stored.' }) recoveryCodes: string[];
}

export class IdentitiesDto {
  @ApiProperty({ type: 'array', items: { type: 'object' } }) identities: Array<{ provider: string; status: string; verifiedAt: string | null; lastUsedAt: string | null; createdAt: string; usableForSignIn: boolean }>;
  @ApiProperty() hasPassword: boolean;
  @ApiProperty({ type: 'object', additionalProperties: true }) email: { address: string | null; verified: boolean };
  @ApiProperty({ type: 'object', additionalProperties: true }) mobile: { number: string | null; verified: boolean; verificationMethod: string | null; usableAsLoginIdentifier: boolean; usableForRecovery: false; note: string | null };
}

export class MeDto {
  @ApiProperty() userId: string;
  @ApiProperty() accountType: string;
  @ApiProperty({ type: [String] }) permissions: string[];
  @ApiProperty() sessionId: string;
  @ApiProperty() mfa: boolean;
  @ApiPropertyOptional() driver?: { approvalStatus: string; eligibilityStatus: string; eligible: boolean };
}

export class StepUpResultDto {
  @ApiProperty() verifiedAt: string;
  @ApiProperty({ example: 300 }) validForSeconds: number;
}

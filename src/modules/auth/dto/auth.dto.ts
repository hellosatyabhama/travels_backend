import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { ConsentRefDto, DeviceDto } from './common.dto';

const PW_MAX = 1024; // transport-level cap; the policy enforces the configured maximum

export class RegisterDto {
  @ApiProperty({ example: 'Asha Verma' }) @IsString() @Length(1, 150) displayName: string;
  @ApiPropertyOptional({ example: 'asha@example.com' }) @IsOptional() @trim() @IsEmail() @MaxLength(254) email?: string;
  @ApiPropertyOptional({ example: '+919876543210', description: 'E.164, or a national number using the default calling code.' }) @IsOptional() @trim() @IsString() @MaxLength(20) mobile?: string;
  @ApiProperty({ minLength: 15, description: 'At least 15 characters. Passphrases welcome; no composition rules.' }) @IsString() @MaxLength(PW_MAX) password: string;
  @ApiPropertyOptional({ type: DeviceDto }) @IsOptional() @ValidateNested() @Type(() => DeviceDto) device?: DeviceDto;
  @ApiPropertyOptional({ type: [ConsentRefDto] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => ConsentRefDto) consents?: ConsentRefDto[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() marketingOptIn?: boolean;
}

export class LoginDto {
  @ApiProperty({ example: 'asha@example.com', description: 'Email address or mobile number.' }) @IsString() @Length(3, 254) identifier: string;
  @ApiProperty() @IsString() @MaxLength(PW_MAX) password: string;
  @ApiPropertyOptional({ type: DeviceDto }) @IsOptional() @ValidateNested() @Type(() => DeviceDto) device?: DeviceDto;
}

export class GoogleAuthDto {
  @ApiProperty({ description: 'Google ID token (JWT). Access tokens are rejected.' }) @IsString() @MinLength(20) @MaxLength(4096) idToken: string;
  @ApiPropertyOptional({ enum: ['customer', 'driver'], description: 'Only used when the Google account is new. Defaults to customer. Staff cannot use Google.' }) @IsOptional() @IsIn(['customer', 'driver']) accountType?: 'customer' | 'driver';
  @ApiPropertyOptional({ type: DeviceDto }) @IsOptional() @ValidateNested() @Type(() => DeviceDto) device?: DeviceDto;
  @ApiPropertyOptional({ type: [ConsentRefDto] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => ConsentRefDto) consents?: ConsentRefDto[];
}

export class RefreshDto {
  @ApiPropertyOptional({ description: 'Mobile clients send the token here. Web clients rely on the HttpOnly cookie.' }) @IsOptional() @IsString() @MaxLength(200) refreshToken?: string;
}

export class EmailRequestDto {
  @ApiProperty({ example: 'asha@example.com' }) @IsString() @MaxLength(254) email: string;
}

export class ChangeEmailDto {
  @ApiProperty({ example: 'asha.new@example.test', description: 'The new sign-in email. The account keeps its current address until this one is confirmed.' }) @IsString() @MaxLength(254) newEmail: string;
}

export class TokenDto {
  @ApiProperty() @IsString() @Length(20, 200) token: string;
}

export class ResetPasswordDto {
  @ApiProperty() @IsString() @Length(20, 200) token: string;
  @ApiProperty({ minLength: 15 }) @IsString() @MaxLength(PW_MAX) newPassword: string;
}

export class ChangePasswordDto {
  @ApiProperty() @IsString() @MaxLength(PW_MAX) currentPassword: string;
  @ApiProperty({ minLength: 15 }) @IsString() @MaxLength(PW_MAX) newPassword: string;
}

export class SetPasswordDto {
  @ApiProperty({ minLength: 15 }) @IsString() @MaxLength(PW_MAX) newPassword: string;
}

export class GoogleLinkDto {
  @ApiProperty() @IsString() @MinLength(20) @MaxLength(4096) idToken: string;
}

export class StepUpDto {
  @ApiPropertyOptional({ description: 'Customers/drivers with a password.' }) @IsOptional() @IsString() @MaxLength(PW_MAX) password?: string;
  @ApiPropertyOptional({ description: 'Staff: 6 digit TOTP code.' }) @IsOptional() @IsString() @Length(6, 6) code?: string;
  @ApiPropertyOptional({ description: 'Staff: single-use recovery code.' }) @IsOptional() @IsString() @MaxLength(40) recoveryCode?: string;
  @ApiPropertyOptional({ description: 'Google-only accounts: a fresh Google ID token.' }) @IsOptional() @IsString() @MaxLength(4096) idToken?: string;
}

export class MobileClaimDto {
  @ApiProperty({ example: '+919876543210' }) @IsString() @MaxLength(20) mobile: string;
}

export class MfaConfirmDto {
  @ApiProperty({ example: '123456' }) @IsString() @Length(6, 6) code: string;
}

export class MfaChallengeVerifyDto {
  @ApiProperty({ description: 'The restricted challenge token returned by /auth/login.' }) @IsString() @MaxLength(4096) challengeToken: string;
  @ApiPropertyOptional({ example: '123456' }) @IsOptional() @IsString() @Length(6, 6) code?: string;
  @ApiPropertyOptional({ description: 'Single-use recovery code (alternative to a TOTP code).' }) @IsOptional() @IsString() @MaxLength(40) recoveryCode?: string;
}

export class AdminMfaResetDto {
  @ApiProperty({ minLength: 10, description: 'Why the reset is justified (recorded in the append-only reset history).' }) @IsString() @Length(10, 500) reason: string;
}

export class AdminRoleDto {
  @ApiProperty({ example: 'OPERATIONS' }) @IsString() @Length(2, 40) roleCode: string;
}

export class AdminMobileVerifyDto {
  @ApiProperty({ format: "uuid" }) @IsUUID() userId: string;
  @ApiProperty({ example: '+919876543210' }) @IsString() @MaxLength(20) mobile: string;
  @ApiProperty({ description: 'Evidence reference/explanation of out-of-band ownership verification.' }) @IsString() @Length(10, 500) evidence: string;
}

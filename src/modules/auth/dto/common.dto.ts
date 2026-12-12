import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class DeviceDto {
  @ApiPropertyOptional({ example: 'a1b2c3d4-device-id', description: 'Client-asserted identifier. NOT cryptographic proof of device ownership.' })
  @IsOptional() @IsString() @MaxLength(200) @Matches(/^[A-Za-z0-9._:@/+=-]+$/)
  deviceId?: string;

  @ApiPropertyOptional({ example: 'Pixel 8' })
  @IsOptional() @IsString() @MaxLength(150)
  deviceName?: string;

  @ApiProperty({ enum: ['android', 'ios', 'web', 'other'], example: 'android' })
  @IsIn(['android', 'ios', 'web', 'other'])
  platform: 'android' | 'ios' | 'web' | 'other';
}

export class ConsentRefDto {
  @ApiProperty({ format: 'uuid', description: 'Id of a published legal document the user accepted.' })
  @IsUUID()
  legalDocumentId: string;
}

export class UserSummaryDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['customer', 'driver', 'staff', 'fleet_partner'] }) accountType: string;
  @ApiProperty({ nullable: true }) displayName: string | null;
  @ApiProperty({ nullable: true }) email: string | null;
  @ApiProperty() emailVerified: boolean;
  @ApiProperty({ nullable: true }) mobile: string | null;
  @ApiProperty({ description: 'true only after admin verification. An unverified number is a claim, not proof of ownership.' }) mobileVerified: boolean;
  @ApiProperty({ type: [String] }) roles: string[];
  @ApiPropertyOptional({ description: 'Present for drivers. Authentication never implies operational eligibility.' }) driver?: { approvalStatus: string; eligibilityStatus: string };
}

export class TokenPairDto {
  @ApiProperty({ description: 'RS256 JWT, 15 minutes.' }) accessToken: string;
  @ApiProperty({ example: 900 }) accessTokenExpiresIn: number;
  @ApiProperty({ description: 'Opaque single-use token. Omitted from the body for web clients (HttpOnly cookie).' }) refreshToken?: string;
  @ApiProperty() refreshTokenExpiresAt: string;
  @ApiProperty({ example: 'Bearer' }) tokenType: 'Bearer';
}

export class AuthenticatedDto {
  @ApiProperty({ example: 'authenticated' }) status: 'authenticated';
  @ApiProperty({ type: TokenPairDto }) tokens: TokenPairDto;
  @ApiProperty({ type: UserSummaryDto }) user: UserSummaryDto;
}

export class MessageDto {
  @ApiProperty({ example: 'If the details are valid, a message has been sent.' }) message: string;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsEmail, IsIn, IsInt, Max, Min, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateNested } from 'class-validator';

export class TaxComponentDto {
  @ApiProperty({ example: 'cgst', enum: ['cgst', 'sgst', 'igst', 'cess', 'tcs', 'other'], description: 'The label printed on the invoice. It carries no rate and no applicability rule: which components apply, and their shares, are chosen by the approver.' }) @IsIn(['cgst', 'sgst', 'igst', 'cess', 'tcs', 'other']) type: string;
  @ApiProperty({ description: 'Share of the booking\'s frozen tax amount, in basis points; all shares must add up to 10000.' }) @Type(() => Number) @IsInt() @Min(0) @Max(10000) shareBps: number;
  @ApiProperty({ description: 'The rate to print for this component, in basis points (informational: amounts come from the booking, not from this rate).' }) @Type(() => Number) @IsInt() @Min(0) @Max(10000) rateBps: number;
}
export class CreateTaxPolicyDto {
  @ApiProperty() @IsUUID() supplierBillingProfileId: string;
  @ApiProperty({ enum: ['split_booking_tax', 'no_tax_approved'] }) @IsIn(['split_booking_tax', 'no_tax_approved']) taxMode: 'split_booking_tax' | 'no_tax_approved';
  @ApiPropertyOptional({ type: [TaxComponentDto] }) @IsOptional() @IsArray() @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => TaxComponentDto) components?: TaxComponentDto[];
  @ApiProperty({ enum: ['half_up', 'floor', 'ceil'] }) @IsIn(['half_up', 'floor', 'ceil']) roundingMode: 'half_up' | 'floor' | 'ceil';
  @ApiProperty() @IsDateString() effectiveFrom: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString() effectiveUntil?: string | null;
}
export class CreateSupplierProfileDto {
  @ApiProperty() @IsString() @Length(2, 200) legalName: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, { message: 'gstin has an invalid format' }) gstin?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/) pan?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsEmail() email?: string | null;
  @ApiProperty() @IsString() @Length(2, 200) addressLine1: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(200) addressLine2?: string | null;
  @ApiProperty() @IsString() @Length(2, 100) city: string;
  @ApiPropertyOptional({ nullable: true, description: '2-digit state code.' }) @IsOptional() @Matches(/^[0-9]{2}$/) stateCode?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(20) postalCode?: string | null;
}

import { MAX_API_MINOR } from '../../finance/money';
import { MONEY_IN, MONEY_OUT, MONEY_OUT_SIGNED } from '../../finance/money-schema';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { page } from '../../dispatch/dispatch-dto-support';

export class InvoiceQuery extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
  @ApiPropertyOptional({ enum: ['draft', 'issued', 'cancelled'], description: 'Staff only; a customer sees issued invoices only.' }) @IsOptional() @IsIn(['draft', 'issued', 'cancelled']) status?: string;
}
export class CreditNoteQuery extends PaginationDto { @ApiPropertyOptional() @IsOptional() @IsUUID() invoiceId?: string; }
export class InvoiceSummaryDto {
  @ApiProperty() id: string; @ApiProperty({ nullable: true, type: String }) invoiceNumber: string | null; @ApiProperty() bookingId: string; @ApiProperty() invoiceType: string; @ApiProperty() status: string;
  @ApiProperty() billVersion: number; @ApiProperty() currency: string; @ApiProperty({ ...MONEY_OUT, description: 'Integer minor units (paise).' }) subtotalMinor: number; @ApiProperty({ ...MONEY_OUT }) discountMinor: number; @ApiProperty({ ...MONEY_OUT }) taxMinor: number; @ApiProperty({ ...MONEY_OUT }) totalMinor: number;
  @ApiProperty({ nullable: true, type: String }) issuedAt: string | null; @ApiProperty() createdAt: string; @ApiProperty() pdfAvailable: boolean;
}
export const InvoicePage = page(InvoiceSummaryDto, 'InvoicePage');
export class CreditNoteSummaryDto {
  @ApiProperty() id: string; @ApiProperty({ nullable: true, type: String }) creditNoteNumber: string | null; @ApiProperty() invoiceId: string; @ApiProperty() status: string; @ApiProperty() reason: string; @ApiProperty() currency: string;
  @ApiProperty({ ...MONEY_OUT }) subtotalMinor: number; @ApiProperty({ ...MONEY_OUT }) taxMinor: number; @ApiProperty({ ...MONEY_OUT }) totalMinor: number; @ApiProperty({ nullable: true, type: String }) issuedAt: string | null; @ApiProperty() pdfAvailable: boolean;
}
export const CreditNotePage = page(CreditNoteSummaryDto, 'CreditNotePage');

export class SeriesDto { @ApiProperty({ description: 'The approved numbering series (configured by finance; the system has no default).' }) @IsString() @Matches(/^[A-Za-z0-9_-]{1,30}$/) seriesCode: string; }
export class CancelDraftDto { @ApiProperty() @IsString() @Length(3, 300) reason: string; }
export class CreateSequenceDto {
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9_-]{1,30}$/) seriesCode: string;
  @ApiProperty({ example: '2026-27' }) @Matches(/^[0-9]{4}-[0-9]{2}$/) financialYear: string;
  @ApiProperty({ description: 'Approved prefix printed in the number (D-FIN-09).' }) @IsString() @Matches(/^[A-Za-z0-9_-]{1,20}$/) prefix: string;
}
export class CreditNoteItemDto {
  @ApiPropertyOptional({ nullable: true, description: 'The invoice line being credited (enforces the per-line limit).' }) @IsOptional() @IsUUID() invoiceItemId?: string | null;
  @ApiProperty() @IsString() @Length(1, 500) description: string;
  @ApiProperty({ ...MONEY_IN, description: 'Integer minor units (paise).' }) @IsInt() @Min(0) @Max(MAX_API_MINOR) taxableAmountMinor: number;
  @ApiProperty({ ...MONEY_IN }) @IsInt() @Min(0) @Max(MAX_API_MINOR) taxMinor: number;
}
export class CreateCreditNoteDto {
  @ApiProperty({ description: 'A stable key from the caller; repeating it returns the same draft.' }) @IsString() @Matches(/^[A-Za-z0-9:_.-]{8,128}$/) idempotencyKey: string;
  @ApiProperty() @IsString() @Length(3, 500) reason: string;
  @ApiPropertyOptional({ nullable: true, description: 'Optional link to a Phase 14 refund of the same booking. A credit note is NOT proof that the refund was paid.' }) @IsOptional() @IsUUID() refundId?: string | null;
  @ApiProperty({ type: [CreditNoteItemDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CreditNoteItemDto) items: CreditNoteItemDto[];
}
export class DraftResultDto { @ApiProperty() id: string; @ApiProperty() status: string; }
export class IssuedResultDto { @ApiProperty() id: string; @ApiProperty() status: string; @ApiPropertyOptional() invoiceNumber?: string; @ApiPropertyOptional() creditNoteNumber?: string; }
export { MaxLength };

import { MAX_API_MINOR } from './money';
import { MONEY_IN, MONEY_OUT, MONEY_OUT_SIGNED } from './money-schema';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { page } from '../dispatch/dispatch-dto-support';


export class StatusQuery extends PaginationDto { @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 40) status?: string; }
export class EarningQuery extends StatusQuery { @ApiPropertyOptional({ description: 'Fleet partners: only earnings of this vehicle.' }) @IsOptional() @IsUUID() vehicleId?: string; }
export class AdminEarningQuery extends StatusQuery { @ApiPropertyOptional({ enum: ['driver', 'fleet_partner'], default: 'driver' }) @IsOptional() @IsIn(['driver', 'fleet_partner']) kind?: 'driver' | 'fleet_partner'; }
export class StatementQuery {
  @ApiProperty({ description: 'Inclusive start (ISO 8601).' }) @IsDateString() from: string;
  @ApiProperty({ description: 'Exclusive end (ISO 8601); at most 366 days after from.' }) @IsDateString() to: string;
}
export class FinanceReasonDto { @ApiProperty() @IsString() @Length(3, 300) reason: string; }

export class BalancesDto {
  @ApiProperty() currency: string;
  @ApiProperty({ ...MONEY_OUT, description: 'Earned, still inside the hold period. Integer minor units (paise).' }) pendingMinor: number;
  @ApiProperty({ ...MONEY_OUT }) onHoldMinor: number; @ApiProperty({ ...MONEY_OUT, description: 'Past the hold and in no settlement.' }) availableMinor: number;
  @ApiProperty({ ...MONEY_OUT, description: 'Inside an active settlement or payout.' }) reservedMinor: number; @ApiProperty({ ...MONEY_OUT, description: 'Settled by a completed payout.' }) paidMinor: number;
  @ApiProperty() earnings: number; @ApiProperty({ type: [String] }) notes: string[];
}
export class EarningDto {
  @ApiProperty() id: string; @ApiProperty() tripId: string; @ApiProperty() billVersion: number; @ApiProperty() currency: string; @ApiProperty({ ...MONEY_OUT }) grossMinor: number; @ApiProperty({ ...MONEY_OUT }) commissionMinor: number;
  @ApiProperty({ ...MONEY_OUT_SIGNED }) adjustmentsMinor: number; @ApiProperty({ ...MONEY_OUT_SIGNED }) netMinor: number; @ApiProperty() status: string; @ApiProperty() earnedAt: string; @ApiProperty({ nullable: true, type: String }) vehicleId: string | null;
}
export const EarningPage = page(EarningDto, 'EarningPage');
export class SettlementDto {
  @ApiProperty() id: string; @ApiProperty() reference: string; @ApiProperty() currency: string; @ApiProperty() status: string; @ApiProperty({ ...MONEY_OUT }) totalMinor: number; @ApiProperty() itemCount: number;
  @ApiProperty() createdAt: string; @ApiProperty({ nullable: true, type: String }) approvedAt: string | null; @ApiProperty({ nullable: true, type: String }) closedReason: string | null;
}
export const SettlementPage = page(SettlementDto, 'SettlementPage');
export class PayoutDto {
  @ApiProperty() id: string; @ApiProperty() reference: string; @ApiProperty({ nullable: true, type: String }) settlementId: string | null; @ApiProperty({ ...MONEY_OUT }) amountMinor: number; @ApiProperty() currency: string; @ApiProperty() status: string;
  @ApiProperty() attemptCount: number; @ApiProperty({ nullable: true, type: String }) failureReason: string | null; @ApiProperty({ description: 'Masked destination snapshot (type, holder, bank, IFSC, last 4 only).' }) destination: Record<string, unknown>;
  @ApiProperty() createdAt: string; @ApiProperty({ nullable: true, type: String }) completedAt: string | null;
}
export const PayoutPage = page(PayoutDto, 'PayoutPage');
export class DestinationDto {
  @ApiProperty() id: string; @ApiProperty({ enum: ['bank', 'upi'] }) type: string; @ApiProperty() holderName: string; @ApiProperty({ nullable: true, type: String }) bankName: string | null; @ApiProperty({ nullable: true, type: String }) ifsc: string | null;
  @ApiProperty({ description: 'Masked: the identifier is never returned.' }) maskedIdentifier: string; @ApiProperty() status: string; @ApiProperty() isDefault: boolean;
}

export class CreateDestinationDto {
  @ApiProperty({ enum: ['bank', 'upi'] }) @IsIn(['bank', 'upi']) type: 'bank' | 'upi';
  @ApiProperty() @IsString() @Length(2, 120) holderName: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @Length(2, 120) bankName?: string | null;
  @ApiPropertyOptional({ description: 'Bank only. 11 characters.' }) @IsOptional() @Matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/) ifsc?: string | null;
  @ApiPropertyOptional({ description: 'Bank only. Digits; encrypted at rest and never returned.' }) @IsOptional() @IsString() @Length(6, 30) accountNumber?: string;
  @ApiPropertyOptional({ description: 'UPI only. Encrypted at rest and never returned.' }) @IsOptional() @IsString() @Length(3, 100) upiId?: string;
}
export class CreatePayoutDto {
  @ApiProperty() @IsUUID() settlementId: string;
  @ApiProperty({ description: 'A verified destination of the same beneficiary.' }) @IsUUID() payoutAccountId: string;
}
export class GenerateSettlementDto {
  @ApiProperty({ enum: ['driver', 'fleet_partner'] }) @IsIn(['driver', 'fleet_partner']) kind: 'driver' | 'fleet_partner';
  @ApiProperty({ description: 'The driver profile or fleet partner id.' }) @IsUUID() beneficiaryId: string;
}
export class ResolvePayoutDto {
  @ApiProperty({ enum: ['completed', 'failed'] }) @IsIn(['completed', 'failed']) outcome: 'completed' | 'failed';
  @ApiPropertyOptional({ nullable: true, description: 'Required when completed: the provider\'s own reference.' }) @IsOptional() @IsString() @Length(3, 120) providerReference?: string | null;
  @ApiProperty({ description: 'What was checked with the provider.' }) @IsString() @Length(5, 500) note: string;
}
export class CreateRuleDto {
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9_-]{2,40}$/) code: string;
  @ApiProperty() @IsString() @Length(2, 120) name: string;
  @ApiProperty({ enum: ['default', 'fleet_partner', 'driver'] }) @IsIn(['default', 'fleet_partner', 'driver']) scope: 'default' | 'fleet_partner' | 'driver';
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() fleetPartnerId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() driverId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() serviceTypeId?: string | null;
}
export class CreateVersionDto {
  @ApiProperty({ description: 'Percentage of the eligible amount, in basis points (0-10000). There is no default: it is approved by the business (D-FIN-15).' }) @Type(() => Number) @IsInt() @Min(0) @Max(10000) commissionBps: number;
  @ApiPropertyOptional({ ...MONEY_IN, nullable: true, description: 'Fixed fee in minor units (integer).' }) @IsOptional() @IsInt() @Min(0) @Max(MAX_API_MINOR) flatFeeMinor?: number | null;
  @ApiProperty() @IsDateString() effectiveFrom: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString() effectiveUntil?: string | null;
}
export class RunFinanceReconciliationDto { @ApiProperty({ enum: ['ledger', 'earnings', 'invoices', 'settlements', 'payouts', 'all'] }) @IsIn(['ledger', 'earnings', 'invoices', 'settlements', 'payouts', 'all']) type: 'ledger' | 'earnings' | 'invoices' | 'settlements' | 'payouts' | 'all'; }
export class ExceptionQuery extends StatusQuery { @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 60) type?: string; }
export class ResolveExceptionDto {
  @ApiProperty({ enum: ['resolved', 'dismissed', 'under_review'] }) @IsIn(['resolved', 'dismissed', 'under_review']) outcome: 'resolved' | 'dismissed' | 'under_review';
  @ApiProperty() @IsString() @Length(5, 1000) note: string;
  @ApiPropertyOptional({ nullable: true, description: 'Reference of the audited adjustment (credit note, reversal, payout resolution) that corrected the cause.' }) @IsOptional() @IsString() @Length(3, 100) adjustmentRef?: string | null;
}
export class TripIdDto { @ApiProperty() @IsUUID() tripId: string; }

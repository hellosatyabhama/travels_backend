import { Global, Module } from '@nestjs/common';
import { FinanceConfig } from './finance.config';
import { FinanceActors, FinanceEvents, FinanceExceptions } from './finance-support';
import { LedgerService } from './ledger.service';

/** Shared finance plumbing (configuration, ledger writer, outbox events, financial exceptions). Global so billing, invoices, earnings, payouts and reconciliation share ONE implementation. */
@Global()
@Module({ providers: [FinanceConfig, LedgerService, FinanceEvents, FinanceExceptions, FinanceActors], exports: [FinanceConfig, LedgerService, FinanceEvents, FinanceExceptions, FinanceActors] })
export class FinanceCoreModule {}

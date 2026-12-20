// @db-gen:manual
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingModule } from '../billing/billing.module';
import { Invoice, InvoiceItem, InvoiceTaxComponent, CreditNote, CreditNoteItem } from './entities';
import { InvoicePdfService } from './invoice-pdf.service';
import { AdminInvoicesController, CustomerBillingController } from './invoices.controller';
import { InvoicesService } from './invoices.service';

@Module({
  imports: [TypeOrmModule.forFeature([Invoice, InvoiceItem, InvoiceTaxComponent, CreditNote, CreditNoteItem]), BillingModule],
  exports: [TypeOrmModule, InvoicesService, InvoicePdfService],
  controllers: [CustomerBillingController, AdminInvoicesController],
  providers: [InvoicesService, InvoicePdfService],
})
export class InvoicesModule {}

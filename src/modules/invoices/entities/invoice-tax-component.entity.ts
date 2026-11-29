// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { InvoiceTaxComponentTaxType } from '../enums/invoices.enum';
import { Invoice } from './invoice.entity';
import { InvoiceItem } from './invoice-item.entity';

/** Tax breakdown (CGST/SGST/IGST/cess) per invoice or item. */
@Entity('invoice_tax_components')
export class InvoiceTaxComponent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'invoice_id', type: 'uuid' })
  invoiceId: string;

  @ManyToOne(() => Invoice, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'invoice_id', foreignKeyConstraintName: 'fk_invoice_tax_components_invoice_id' })
  invoice: Relation<Invoice>;

  @Column({ name: 'invoice_item_id', type: 'uuid', nullable: true })
  invoiceItemId: string | null;

  @ManyToOne(() => InvoiceItem, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'invoice_item_id', foreignKeyConstraintName: 'fk_invoice_tax_components_invoice_item_id' })
  invoiceItem: Relation<InvoiceItem> | null;

  @Column({ name: 'tax_type', type: 'text' })
  taxType: InvoiceTaxComponentTaxType;

  @Column({ name: 'rate_bps', type: 'integer' })
  rateBps: number;

  @Column({ name: 'taxable_minor', type: 'bigint', transformer: bigintTransformer })
  taxableMinor: bigint;

  @Column({ name: 'tax_minor', type: 'bigint', transformer: bigintTransformer })
  taxMinor: bigint;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

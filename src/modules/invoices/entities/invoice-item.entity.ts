// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import { Invoice } from './invoice.entity';

/** Invoice line items (immutable). */
@Entity('invoice_items')
export class InvoiceItem {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'invoice_id', type: 'uuid' })
  invoiceId: string;

  @ManyToOne(() => Invoice, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'invoice_id', foreignKeyConstraintName: 'fk_invoice_items_invoice_id' })
  invoice: Relation<Invoice>;

  @Column({ name: 'line_number', type: 'smallint' })
  lineNumber: number;

  @Column({ name: 'description', type: 'varchar', length: 300 })
  description: string;

  @Column({ name: 'hsn_sac_code', type: 'varchar', length: 8, nullable: true })
  hsnSacCode: string | null;

  @Column({ name: 'quantity', type: 'numeric', precision: 12, scale: 3 })
  quantity: string;

  @Column({ name: 'unit_amount_minor', type: 'bigint', transformer: bigintTransformer })
  unitAmountMinor: bigint;

  @Column({ name: 'taxable_amount_minor', type: 'bigint', transformer: bigintTransformer })
  taxableAmountMinor: bigint;

  @Column({ name: 'tax_minor', type: 'bigint', transformer: bigintTransformer })
  taxMinor: bigint;

  @Column({ name: 'total_minor', type: 'bigint', transformer: bigintTransformer })
  totalMinor: bigint;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

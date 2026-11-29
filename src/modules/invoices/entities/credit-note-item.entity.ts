// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import { CreditNote } from './credit-note.entity';
import { InvoiceItem } from './invoice-item.entity';

/** Credit note lines. */
@Entity('credit_note_items')
export class CreditNoteItem {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'credit_note_id', type: 'uuid' })
  creditNoteId: string;

  @ManyToOne(() => CreditNote, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'credit_note_id', foreignKeyConstraintName: 'fk_credit_note_items_credit_note_id' })
  creditNote: Relation<CreditNote>;

  @Column({ name: 'invoice_item_id', type: 'uuid', nullable: true })
  invoiceItemId: string | null;

  @ManyToOne(() => InvoiceItem, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'invoice_item_id', foreignKeyConstraintName: 'fk_credit_note_items_invoice_item_id' })
  invoiceItem: Relation<InvoiceItem> | null;

  @Column({ name: 'line_number', type: 'smallint' })
  lineNumber: number;

  @Column({ name: 'description', type: 'varchar', length: 300 })
  description: string;

  @Column({ name: 'taxable_amount_minor', type: 'bigint', transformer: bigintTransformer })
  taxableAmountMinor: bigint;

  @Column({ name: 'tax_minor', type: 'bigint', transformer: bigintTransformer })
  taxMinor: bigint;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

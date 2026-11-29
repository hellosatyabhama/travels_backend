// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { CreditNoteStatus } from '../enums/invoices.enum';
import { Invoice } from './invoice.entity';
import { InvoiceSequence } from '../../billing/entities/invoice-sequence.entity';
import { StoredFile } from '../../uploads/entities/stored-file.entity';

/** Credit notes against an issued invoice. Immutable once issued. */
@Entity('credit_notes')
export class CreditNote {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'credit_note_number', type: 'varchar', length: 40 })
  creditNoteNumber: string;

  @Column({ name: 'invoice_sequence_id', type: 'uuid' })
  invoiceSequenceId: string;

  @ManyToOne(() => InvoiceSequence, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'invoice_sequence_id', foreignKeyConstraintName: 'fk_credit_notes_invoice_sequence_id' })
  invoiceSequence: Relation<InvoiceSequence>;

  @Column({ name: 'sequence_value', type: 'bigint', transformer: bigintTransformer })
  sequenceValue: bigint;

  @Column({ name: 'invoice_id', type: 'uuid' })
  invoiceId: string;

  @ManyToOne(() => Invoice, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'invoice_id', foreignKeyConstraintName: 'fk_credit_notes_invoice_id' })
  invoice: Relation<Invoice>;

  @Column({ name: 'reason', type: 'text' })
  reason: string;

  @Column({ name: 'status', type: 'text' })
  status: CreditNoteStatus;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'subtotal_minor', type: 'bigint', transformer: bigintTransformer })
  subtotalMinor: bigint;

  @Column({ name: 'tax_minor', type: 'bigint', transformer: bigintTransformer })
  taxMinor: bigint;

  @Column({ name: 'total_minor', type: 'bigint', transformer: bigintTransformer })
  totalMinor: bigint;

  @Column({ name: 'pdf_file_id', type: 'uuid', nullable: true })
  pdfFileId: string | null;

  @ManyToOne(() => StoredFile, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'pdf_file_id', foreignKeyConstraintName: 'fk_credit_notes_pdf_file_id' })
  pdfFile: Relation<StoredFile> | null;

  @Column({ name: 'issued_at', type: 'timestamptz', nullable: true })
  issuedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

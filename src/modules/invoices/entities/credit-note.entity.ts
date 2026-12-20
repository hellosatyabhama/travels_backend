// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { CreditNoteStatus } from '../enums/invoices.enum';
import { Invoice } from './invoice.entity';
import { InvoiceSequence } from '../../billing/entities/invoice-sequence.entity';
import { Refund } from '../../refunds/entities/refund.entity';
import { StoredFile } from '../../uploads/entities/stored-file.entity';
import { User } from '../../users/entities/user.entity';

/** Credit notes against an issued invoice. Immutable once issued. */
@Entity('credit_notes')
export class CreditNote {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'credit_note_number', type: 'varchar', length: 40, nullable: true })
  creditNoteNumber: string | null;

  @Column({ name: 'invoice_sequence_id', type: 'uuid', nullable: true })
  invoiceSequenceId: string | null;

  @ManyToOne(() => InvoiceSequence, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'invoice_sequence_id', foreignKeyConstraintName: 'fk_credit_notes_invoice_sequence_id' })
  invoiceSequence: Relation<InvoiceSequence> | null;

  @Column({ name: 'sequence_value', type: 'bigint', transformer: bigintTransformer, nullable: true })
  sequenceValue: bigint | null;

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

  @Column({ name: 'refund_id', type: 'uuid', nullable: true })
  refundId: string | null;

  @ManyToOne(() => Refund, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'refund_id', foreignKeyConstraintName: 'fk_credit_notes_refund_id' })
  refund: Relation<Refund> | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 200, nullable: true })
  idempotencyKey: string | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_credit_notes_created_by' })
  createdByRef: Relation<User> | null;

  @Column({ name: 'issued_by', type: 'uuid', nullable: true })
  issuedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'issued_by', foreignKeyConstraintName: 'fk_credit_notes_issued_by' })
  issuedByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { InvoiceInvoiceType, InvoiceStatus } from '../enums/invoices.enum';
import { BillingProfile } from '../../billing/entities/billing-profile.entity';
import { Booking } from '../../bookings/entities/booking.entity';
import { CustomerProfile } from '../../customers/entities/customer-profile.entity';
import { InvoiceSequence } from '../../billing/entities/invoice-sequence.entity';
import { StoredFile } from '../../uploads/entities/stored-file.entity';
import { TaxPolicyVersion } from '../../billing/entities/tax-policy-version.entity';
import { User } from '../../users/entities/user.entity';

/** Issued tax documents. Immutable once issued; corrections go through credit notes. */
@Entity('invoices')
export class Invoice {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'invoice_number', type: 'varchar', length: 40, nullable: true })
  invoiceNumber: string | null;

  @Column({ name: 'invoice_sequence_id', type: 'uuid', nullable: true })
  invoiceSequenceId: string | null;

  @ManyToOne(() => InvoiceSequence, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'invoice_sequence_id', foreignKeyConstraintName: 'fk_invoices_invoice_sequence_id' })
  invoiceSequence: Relation<InvoiceSequence> | null;

  @Column({ name: 'sequence_value', type: 'bigint', transformer: bigintTransformer, nullable: true })
  sequenceValue: bigint | null;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_invoices_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  @ManyToOne(() => CustomerProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'fk_invoices_customer_id' })
  customer: Relation<CustomerProfile>;

  @Column({ name: 'buyer_billing_profile_id', type: 'uuid', nullable: true })
  buyerBillingProfileId: string | null;

  @ManyToOne(() => BillingProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'buyer_billing_profile_id', foreignKeyConstraintName: 'fk_invoices_buyer_billing_profile_id' })
  buyerBillingProfile: Relation<BillingProfile> | null;

  @Column({ name: 'issuer_billing_profile_id', type: 'uuid' })
  issuerBillingProfileId: string;

  @ManyToOne(() => BillingProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'issuer_billing_profile_id', foreignKeyConstraintName: 'fk_invoices_issuer_billing_profile_id' })
  issuerBillingProfile: Relation<BillingProfile>;

  @Column({ name: 'invoice_type', type: 'text' })
  invoiceType: InvoiceInvoiceType;

  @Column({ name: 'status', type: 'text' })
  status: InvoiceStatus;

  @Column({ name: 'final_bill_version', type: 'integer' })
  finalBillVersion: number;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'subtotal_minor', type: 'bigint', transformer: bigintTransformer })
  subtotalMinor: bigint;

  @Column({ name: 'discount_minor', type: 'bigint', transformer: bigintTransformer })
  discountMinor: bigint;

  @Column({ name: 'tax_minor', type: 'bigint', transformer: bigintTransformer })
  taxMinor: bigint;

  @Column({ name: 'total_minor', type: 'bigint', transformer: bigintTransformer })
  totalMinor: bigint;

  @Column({ name: 'place_of_supply_state_code', type: 'char', length: 2, nullable: true })
  placeOfSupplyStateCode: string | null;

  @Column({ name: 'buyer_snapshot', type: 'jsonb' })
  buyerSnapshot: Record<string, unknown>;

  @Column({ name: 'issuer_snapshot', type: 'jsonb' })
  issuerSnapshot: Record<string, unknown>;

  @Column({ name: 'pdf_file_id', type: 'uuid', nullable: true })
  pdfFileId: string | null;

  @ManyToOne(() => StoredFile, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'pdf_file_id', foreignKeyConstraintName: 'fk_invoices_pdf_file_id' })
  pdfFile: Relation<StoredFile> | null;

  @Column({ name: 'issued_at', type: 'timestamptz', nullable: true })
  issuedAt: Date | null;

  @Column({ name: 'tax_policy_version_id', type: 'uuid', nullable: true })
  taxPolicyVersionId: string | null;

  @ManyToOne(() => TaxPolicyVersion, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'tax_policy_version_id', foreignKeyConstraintName: 'fk_invoices_tax_policy_version_id' })
  taxPolicyVersion: Relation<TaxPolicyVersion> | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_invoices_created_by' })
  createdByRef: Relation<User> | null;

  @Column({ name: 'issued_by', type: 'uuid', nullable: true })
  issuedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'issued_by', foreignKeyConstraintName: 'fk_invoices_issued_by' })
  issuedByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

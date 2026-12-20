// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { FinancialLedgerEntryAccountType, FinancialLedgerEntryDirection, FinancialLedgerEntryEntryType } from '../enums/earnings.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { CustomerProfile } from '../../customers/entities/customer-profile.entity';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { FinancialJournal } from './financial-journal.entity';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';
import { Trip } from '../../trips/entities/trip.entity';

/** Append-only single-entry sub-ledger with explicit debit/credit and journal grouping. Each journal must balance at commit (deferred trigger). */
@Entity('financial_ledger_entries')
export class FinancialLedgerEntry {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'journal_id', type: 'uuid' })
  journalId: string;

  @ManyToOne(() => FinancialJournal, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'journal_id', foreignKeyConstraintName: 'fk_financial_ledger_entries_journal_id' })
  journal: Relation<FinancialJournal>;

  @Column({ name: 'account_type', type: 'text' })
  accountType: FinancialLedgerEntryAccountType;

  @Column({ name: 'driver_id', type: 'uuid', nullable: true })
  driverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_financial_ledger_entries_driver_id' })
  driver: Relation<DriverProfile> | null;

  @Column({ name: 'fleet_partner_id', type: 'uuid', nullable: true })
  fleetPartnerId: string | null;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_financial_ledger_entries_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner> | null;

  @Column({ name: 'customer_id', type: 'uuid', nullable: true })
  customerId: string | null;

  @ManyToOne(() => CustomerProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'fk_financial_ledger_entries_customer_id' })
  customer: Relation<CustomerProfile> | null;

  @Column({ name: 'entry_type', type: 'text' })
  entryType: FinancialLedgerEntryEntryType;

  @Column({ name: 'direction', type: 'text' })
  direction: FinancialLedgerEntryDirection;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'trip_id', type: 'uuid', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_financial_ledger_entries_trip_id' })
  trip: Relation<Trip> | null;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_financial_ledger_entries_booking_id' })
  booking: Relation<Booking> | null;

  @Column({ name: 'bill_version', type: 'integer', nullable: true })
  billVersion: number | null;

  @Column({ name: 'dedupe_key', type: 'varchar', length: 200 })
  dedupeKey: string;

  @Column({ name: 'description', type: 'varchar', length: 300, nullable: true })
  description: string | null;

  @Column({ name: 'posted_at', type: 'timestamptz' })
  postedAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

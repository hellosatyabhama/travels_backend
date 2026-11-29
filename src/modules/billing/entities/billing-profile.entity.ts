// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { BillingProfileProfileType } from '../enums/billing.enum';
import { CustomerProfile } from '../../customers/entities/customer-profile.entity';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';

/** Legal/tax identity used on invoices: the platform issuer, a customer, or a fleet partner. */
@Entity('billing_profiles')
export class BillingProfile {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'profile_type', type: 'text' })
  profileType: BillingProfileProfileType;

  @Column({ name: 'customer_id', type: 'uuid', nullable: true })
  customerId: string | null;

  @ManyToOne(() => CustomerProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'fk_billing_profiles_customer_id' })
  customer: Relation<CustomerProfile> | null;

  @Column({ name: 'fleet_partner_id', type: 'uuid', nullable: true })
  fleetPartnerId: string | null;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_billing_profiles_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner> | null;

  @Column({ name: 'legal_name', type: 'varchar', length: 200 })
  legalName: string;

  @Column({ name: 'gstin', type: 'varchar', length: 15, nullable: true })
  gstin: string | null;

  @Column({ name: 'pan', type: 'varchar', length: 10, nullable: true, select: false })
  pan: string | null;

  @Column({ name: 'email', type: 'citext', nullable: true })
  email: string | null;

  @Column({ name: 'address_line1', type: 'varchar', length: 200 })
  addressLine1: string;

  @Column({ name: 'address_line2', type: 'varchar', length: 200, nullable: true })
  addressLine2: string | null;

  @Column({ name: 'city', type: 'varchar', length: 100 })
  city: string;

  @Column({ name: 'state_code', type: 'char', length: 2, nullable: true })
  stateCode: string | null;

  @Column({ name: 'postal_code', type: 'varchar', length: 12, nullable: true })
  postalCode: string | null;

  @Column({ name: 'country_code', type: 'char', length: 2 })
  countryCode: string;

  @Column({ name: 'is_default', type: 'boolean' })
  isDefault: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}

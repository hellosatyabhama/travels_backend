// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { PayoutAccountAccountType, PayoutAccountStatus } from '../enums/payouts.enum';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';
import { User } from '../../users/entities/user.entity';

/** Beneficiary accounts. Account numbers / UPI IDs are encrypted and excluded from default selection. */
@Entity('payout_accounts')
export class PayoutAccount {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'driver_id', type: 'uuid', nullable: true })
  driverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_payout_accounts_driver_id' })
  driver: Relation<DriverProfile> | null;

  @Column({ name: 'fleet_partner_id', type: 'uuid', nullable: true })
  fleetPartnerId: string | null;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_payout_accounts_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner> | null;

  @Column({ name: 'account_type', type: 'text' })
  accountType: PayoutAccountAccountType;

  @Column({ name: 'account_holder_name', type: 'varchar', length: 150 })
  accountHolderName: string;

  @Column({ name: 'bank_name', type: 'varchar', length: 150, nullable: true })
  bankName: string | null;

  @Column({ name: 'ifsc', type: 'varchar', length: 11, nullable: true })
  ifsc: string | null;

  @Column({ name: 'account_number_encrypted', type: 'text', nullable: true, select: false })
  accountNumberEncrypted: string | null;

  @Column({ name: 'upi_id_encrypted', type: 'text', nullable: true, select: false })
  upiIdEncrypted: string | null;

  @Column({ name: 'account_last4', type: 'varchar', length: 4 })
  accountLast4: string;

  @Column({ name: 'encryption_key_version', type: 'integer' })
  encryptionKeyVersion: number;

  @Column({ name: 'status', type: 'text' })
  status: PayoutAccountStatus;

  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true })
  verifiedAt: Date | null;

  @Column({ name: 'is_default', type: 'boolean' })
  isDefault: boolean;

  @Column({ name: 'identifier_hash', type: 'varchar', length: 64, nullable: true })
  identifierHash: string | null;

  @Column({ name: 'verified_by', type: 'uuid', nullable: true })
  verifiedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'verified_by', foreignKeyConstraintName: 'fk_payout_accounts_verified_by' })
  verifiedByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}

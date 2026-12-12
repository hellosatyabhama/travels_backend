// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { DriverProfileApprovalStatus, DriverProfileAvailabilityStatus, DriverProfileEligibilityStatus } from '../enums/drivers.enum';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';

/** Driver domain profile. Approval/eligibility is independent of authentication status. */
@Entity('driver_profiles')
export class DriverProfile {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_driver_profiles_user_id' })
  user: Relation<User>;

  @Column({ name: 'fleet_partner_id', type: 'uuid', nullable: true })
  fleetPartnerId: string | null;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_driver_profiles_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner> | null;

  @Column({ name: 'licence_number_encrypted', type: 'text', nullable: true, select: false })
  licenceNumberEncrypted: string | null;

  @Column({ name: 'licence_number_hash', type: 'char', length: 64, nullable: true, select: false })
  licenceNumberHash: string | null;

  @Column({ name: 'licence_number_last4', type: 'varchar', length: 4, nullable: true })
  licenceNumberLast4: string | null;

  @Column({ name: 'licence_class', type: 'varchar', length: 30, nullable: true })
  licenceClass: string | null;

  @Column({ name: 'licence_issued_on', type: 'date', nullable: true })
  licenceIssuedOn: string | null;

  @Column({ name: 'licence_valid_until', type: 'date', nullable: true })
  licenceValidUntil: string | null;

  @Column({ name: 'approval_status', type: 'text' })
  approvalStatus: DriverProfileApprovalStatus;

  @Column({ name: 'eligibility_status', type: 'text' })
  eligibilityStatus: DriverProfileEligibilityStatus;

  @Column({ name: 'eligibility_reason', type: 'varchar', length: 200, nullable: true })
  eligibilityReason: string | null;

  @Column({ name: 'availability_status', type: 'text' })
  availabilityStatus: DriverProfileAvailabilityStatus;

  @Column({ name: 'default_vehicle_id', type: 'uuid', nullable: true })
  defaultVehicleId: string | null;

  @ManyToOne(() => Vehicle, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'default_vehicle_id', foreignKeyConstraintName: 'fk_driver_profiles_default_vehicle_id' })
  defaultVehicle: Relation<Vehicle> | null;

  @Column({ name: 'rating_average', type: 'numeric', precision: 3, scale: 2, nullable: true })
  ratingAverage: string | null;

  @Column({ name: 'rating_count', type: 'integer' })
  ratingCount: number;

  @Column({ name: 'date_of_birth', type: 'date', nullable: true })
  dateOfBirth: string | null;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_driver_profiles_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}

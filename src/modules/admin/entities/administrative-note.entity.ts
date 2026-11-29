// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Booking } from '../../bookings/entities/booking.entity';
import { CustomerProfile } from '../../customers/entities/customer-profile.entity';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';
import { SupportTicket } from '../../support/entities/support-ticket.entity';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';

/** Staff-only notes attached to exactly one explicit subject (no polymorphic references). */
@Entity('administrative_notes')
export class AdministrativeNote {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'author_user_id', type: 'uuid' })
  authorUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'author_user_id', foreignKeyConstraintName: 'fk_administrative_notes_author_user_id' })
  authorUser: Relation<User>;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_administrative_notes_booking_id' })
  booking: Relation<Booking> | null;

  @Column({ name: 'customer_id', type: 'uuid', nullable: true })
  customerId: string | null;

  @ManyToOne(() => CustomerProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'fk_administrative_notes_customer_id' })
  customer: Relation<CustomerProfile> | null;

  @Column({ name: 'driver_id', type: 'uuid', nullable: true })
  driverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_administrative_notes_driver_id' })
  driver: Relation<DriverProfile> | null;

  @Column({ name: 'vehicle_id', type: 'uuid', nullable: true })
  vehicleId: string | null;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_id', foreignKeyConstraintName: 'fk_administrative_notes_vehicle_id' })
  vehicle: Relation<Vehicle> | null;

  @Column({ name: 'fleet_partner_id', type: 'uuid', nullable: true })
  fleetPartnerId: string | null;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_administrative_notes_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner> | null;

  @Column({ name: 'support_ticket_id', type: 'uuid', nullable: true })
  supportTicketId: string | null;

  @ManyToOne(() => SupportTicket, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'support_ticket_id', foreignKeyConstraintName: 'fk_administrative_notes_support_ticket_id' })
  supportTicket: Relation<SupportTicket> | null;

  @Column({ name: 'note', type: 'text' })
  note: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { EnquirySource, EnquiryStatus } from '../enums/enquiries.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';
import { User } from '../../users/entities/user.entity';

/** Public travel enquiries captured from website/app/phone. */
@Entity('enquiries')
export class Enquiry {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'enquiry_number', type: 'varchar', length: 20 })
  enquiryNumber: string;

  @Column({ name: 'full_name', type: 'varchar', length: 150 })
  fullName: string;

  @Column({ name: 'email', type: 'citext', nullable: true })
  email: string | null;

  @Column({ name: 'phone', type: 'varchar', length: 16, nullable: true })
  phone: string | null;

  @Column({ name: 'service_type_id', type: 'uuid', nullable: true })
  serviceTypeId: string | null;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_enquiries_service_type_id' })
  serviceType: Relation<ServiceType> | null;

  @Column({ name: 'pickup_text', type: 'varchar', length: 300, nullable: true })
  pickupText: string | null;

  @Column({ name: 'drop_text', type: 'varchar', length: 300, nullable: true })
  dropText: string | null;

  @Column({ name: 'travel_date', type: 'date', nullable: true })
  travelDate: string | null;

  @Column({ name: 'passenger_count', type: 'smallint', nullable: true })
  passengerCount: number | null;

  @Column({ name: 'message', type: 'text', nullable: true })
  message: string | null;

  @Column({ name: 'source', type: 'text' })
  source: EnquirySource;

  @Column({ name: 'status', type: 'text' })
  status: EnquiryStatus;

  @Column({ name: 'assigned_to', type: 'uuid', nullable: true })
  assignedTo: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'assigned_to', foreignKeyConstraintName: 'fk_enquiries_assigned_to' })
  assignedToRef: Relation<User> | null;

  @Column({ name: 'converted_booking_id', type: 'uuid', nullable: true })
  convertedBookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'converted_booking_id', foreignKeyConstraintName: 'fk_enquiries_converted_booking_id' })
  convertedBooking: Relation<Booking> | null;

  @Column({ name: 'ip_address', type: 'inet', nullable: true })
  ipAddress: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

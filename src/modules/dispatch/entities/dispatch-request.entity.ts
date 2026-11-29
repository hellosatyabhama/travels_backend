// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { DispatchRequestStatus } from '../enums/dispatch.enum';
import { Booking } from '../../bookings/entities/booking.entity';

/** Work item asking operations to assign a driver and vehicle to a confirmed booking. */
@Entity('dispatch_requests')
export class DispatchRequest {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_dispatch_requests_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'status', type: 'text' })
  status: DispatchRequestStatus;

  @Column({ name: 'priority', type: 'smallint' })
  priority: number;

  @Column({ name: 'due_by', type: 'timestamptz', nullable: true })
  dueBy: Date | null;

  @Column({ name: 'requested_at', type: 'timestamptz' })
  requestedAt: Date;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ name: 'notes', type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

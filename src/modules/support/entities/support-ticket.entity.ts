// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { SupportTicketPriority, SupportTicketRequesterType, SupportTicketStatus } from '../enums/support.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { PaymentOrder } from '../../payments/entities/payment-order.entity';
import { SupportCategory } from './support-category.entity';
import { Trip } from '../../trips/entities/trip.entity';
import { User } from '../../users/entities/user.entity';

/** Support tickets for customers, drivers and partners, optionally linked to booking/payment/trip. */
@Entity('support_tickets')
export class SupportTicket {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'ticket_number', type: 'varchar', length: 20 })
  ticketNumber: string;

  @Column({ name: 'requester_user_id', type: 'uuid' })
  requesterUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'requester_user_id', foreignKeyConstraintName: 'fk_support_tickets_requester_user_id' })
  requesterUser: Relation<User>;

  @Column({ name: 'requester_type', type: 'text' })
  requesterType: SupportTicketRequesterType;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_support_tickets_booking_id' })
  booking: Relation<Booking> | null;

  @Column({ name: 'payment_order_id', type: 'uuid', nullable: true })
  paymentOrderId: string | null;

  @ManyToOne(() => PaymentOrder, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'payment_order_id', foreignKeyConstraintName: 'fk_support_tickets_payment_order_id' })
  paymentOrder: Relation<PaymentOrder> | null;

  @Column({ name: 'trip_id', type: 'uuid', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_support_tickets_trip_id' })
  trip: Relation<Trip> | null;

  @Column({ name: 'category_id', type: 'uuid' })
  categoryId: string;

  @ManyToOne(() => SupportCategory, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'category_id', foreignKeyConstraintName: 'fk_support_tickets_category_id' })
  category: Relation<SupportCategory>;

  @Column({ name: 'subject', type: 'varchar', length: 200 })
  subject: string;

  @Column({ name: 'description', type: 'text' })
  description: string;

  @Column({ name: 'priority', type: 'text' })
  priority: SupportTicketPriority;

  @Column({ name: 'status', type: 'text' })
  status: SupportTicketStatus;

  @Column({ name: 'assigned_to', type: 'uuid', nullable: true })
  assignedTo: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'assigned_to', foreignKeyConstraintName: 'fk_support_tickets_assigned_to' })
  assignedToRef: Relation<User> | null;

  @Column({ name: 'team', type: 'varchar', length: 60, nullable: true })
  team: string | null;

  @Column({ name: 'sla_due_at', type: 'timestamptz', nullable: true })
  slaDueAt: Date | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ name: 'reopened_count', type: 'integer' })
  reopenedCount: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}

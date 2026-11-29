// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { BookingNoteVisibility } from '../enums/bookings.enum';
import { Booking } from './booking.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only notes on a booking (internal or customer-visible). */
@Entity('booking_notes')
export class BookingNote {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_booking_notes_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'author_user_id', type: 'uuid' })
  authorUserId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'author_user_id', foreignKeyConstraintName: 'fk_booking_notes_author_user_id' })
  authorUser: Relation<User>;

  @Column({ name: 'visibility', type: 'text' })
  visibility: BookingNoteVisibility;

  @Column({ name: 'note', type: 'text' })
  note: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

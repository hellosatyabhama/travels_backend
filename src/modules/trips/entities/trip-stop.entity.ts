// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { TripStopStopType } from '../enums/trips.enum';
import { BookingStop } from '../../bookings/entities/booking-stop.entity';
import { Trip } from './trip.entity';

/** Actual stop execution (arrival / departure / waiting) per planned booking stop. */
@Entity('trip_stops')
export class TripStop {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_trip_stops_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'booking_stop_id', type: 'uuid', nullable: true })
  bookingStopId: string | null;

  @ManyToOne(() => BookingStop, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_stop_id', foreignKeyConstraintName: 'fk_trip_stops_booking_stop_id' })
  bookingStop: Relation<BookingStop> | null;

  @Column({ name: 'stop_sequence', type: 'smallint' })
  stopSequence: number;

  @Column({ name: 'stop_type', type: 'text' })
  stopType: TripStopStopType;

  @Column({ name: 'planned_at', type: 'timestamptz', nullable: true })
  plannedAt: Date | null;

  @Column({ name: 'arrived_at', type: 'timestamptz', nullable: true })
  arrivedAt: Date | null;

  @Column({ name: 'departed_at', type: 'timestamptz', nullable: true })
  departedAt: Date | null;

  @Column({ name: 'waiting_minutes', type: 'integer' })
  waitingMinutes: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

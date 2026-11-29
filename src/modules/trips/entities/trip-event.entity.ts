// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { TripEventEventType, TripEventOutcome } from '../enums/trips.enum';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { Trip } from './trip.entity';

/** Append-only trip event log. (driver_id, client_event_id) dedupes offline replays. */
@Entity('trip_events')
export class TripEvent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_trip_events_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'driver_id', type: 'uuid', nullable: true })
  driverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_trip_events_driver_id' })
  driver: Relation<DriverProfile> | null;

  @Column({ name: 'client_event_id', type: 'varchar', length: 100, nullable: true })
  clientEventId: string | null;

  @Column({ name: 'client_seq', type: 'integer', nullable: true })
  clientSeq: number | null;

  @Column({ name: 'event_type', type: 'text' })
  eventType: TripEventEventType;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @Column({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;

  @Column({ name: 'payload', type: 'jsonb' })
  payload: Record<string, unknown>;

  @Column({ name: 'outcome', type: 'text' })
  outcome: TripEventOutcome;
}

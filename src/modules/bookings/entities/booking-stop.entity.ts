// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { BookingStopStopType } from '../enums/bookings.enum';
import { Booking } from './booking.entity';
import { Place } from '../../places/entities/place.entity';

/** Ordered pick-up, intermediate and drop stops of a booking. */
@Entity('booking_stops')
export class BookingStop {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_booking_stops_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'stop_sequence', type: 'smallint' })
  stopSequence: number;

  @Column({ name: 'stop_type', type: 'text' })
  stopType: BookingStopStopType;

  @Column({ name: 'place_id', type: 'uuid', nullable: true })
  placeId: string | null;

  @ManyToOne(() => Place, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'place_id', foreignKeyConstraintName: 'fk_booking_stops_place_id' })
  place: Relation<Place> | null;

  @Column({ name: 'address', type: 'text' })
  address: string;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326 })
  location: GeoJson;

  @Column({ name: 'planned_at', type: 'timestamptz', nullable: true })
  plannedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

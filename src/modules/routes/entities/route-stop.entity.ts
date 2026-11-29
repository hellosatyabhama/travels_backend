// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Place } from '../../places/entities/place.entity';
import { Route } from './route.entity';

/** Ordered intermediate stops on a route. */
@Entity('route_stops')
export class RouteStop {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'route_id', type: 'uuid' })
  routeId: string;

  @ManyToOne(() => Route, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'route_id', foreignKeyConstraintName: 'fk_route_stops_route_id' })
  route: Relation<Route>;

  @Column({ name: 'place_id', type: 'uuid' })
  placeId: string;

  @ManyToOne(() => Place, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'place_id', foreignKeyConstraintName: 'fk_route_stops_place_id' })
  place: Relation<Place>;

  @Column({ name: 'stop_sequence', type: 'smallint' })
  stopSequence: number;

  @Column({ name: 'distance_from_origin_km', type: 'numeric', precision: 9, scale: 2 })
  distanceFromOriginKm: string;

  @Column({ name: 'duration_from_origin_minutes', type: 'integer' })
  durationFromOriginMinutes: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import { State } from './state.entity';

/** Cities in which the platform may operate. */
@Entity('cities')
export class City {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'state_id', type: 'uuid' })
  stateId: string;

  @ManyToOne(() => State, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'state_id', foreignKeyConstraintName: 'fk_cities_state_id' })
  state: Relation<State>;

  @Column({ name: 'name', type: 'varchar', length: 100 })
  name: string;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326, nullable: true })
  location: GeoJson | null;

  @Column({ name: 'timezone', type: 'varchar', length: 64 })
  timezone: string;

  @Column({ name: 'is_active', type: 'boolean' })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import { Place } from '../../places/entities/place.entity';
import { SearchRequest } from './search-request.entity';

/** Intermediate stops of a search request. */
@Entity('search_request_stops')
export class SearchRequestStop {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'search_request_id', type: 'uuid' })
  searchRequestId: string;

  @ManyToOne(() => SearchRequest, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'search_request_id', foreignKeyConstraintName: 'fk_search_request_stops_search_request_id' })
  searchRequest: Relation<SearchRequest>;

  @Column({ name: 'stop_sequence', type: 'smallint' })
  stopSequence: number;

  @Column({ name: 'place_id', type: 'uuid', nullable: true })
  placeId: string | null;

  @ManyToOne(() => Place, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'place_id', foreignKeyConstraintName: 'fk_search_request_stops_place_id' })
  place: Relation<Place> | null;

  @Column({ name: 'address', type: 'text' })
  address: string;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326 })
  location: GeoJson;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

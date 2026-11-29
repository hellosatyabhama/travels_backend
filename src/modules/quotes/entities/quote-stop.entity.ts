// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { GeoJson } from '../../../database/types/geo-json';
import type { QuoteStopStopType } from '../enums/quotes.enum';
import { Place } from '../../places/entities/place.entity';
import { Quote } from './quote.entity';

/** Pick-up, intermediate, drop and return stops frozen with the quote. */
@Entity('quote_stops')
export class QuoteStop {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'quote_id', type: 'uuid' })
  quoteId: string;

  @ManyToOne(() => Quote, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'quote_id', foreignKeyConstraintName: 'fk_quote_stops_quote_id' })
  quote: Relation<Quote>;

  @Column({ name: 'stop_sequence', type: 'smallint' })
  stopSequence: number;

  @Column({ name: 'stop_type', type: 'text' })
  stopType: QuoteStopStopType;

  @Column({ name: 'place_id', type: 'uuid', nullable: true })
  placeId: string | null;

  @ManyToOne(() => Place, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'place_id', foreignKeyConstraintName: 'fk_quote_stops_place_id' })
  place: Relation<Place> | null;

  @Column({ name: 'address', type: 'text' })
  address: string;

  @Column('geometry', { name: 'location', spatialFeatureType: 'Point', srid: 4326 })
  location: GeoJson;

  @Column({ name: 'planned_at', type: 'timestamptz', nullable: true })
  plannedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

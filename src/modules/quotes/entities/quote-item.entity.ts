// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { QuoteItemItemType } from '../enums/quotes.enum';
import { Quote } from './quote.entity';

/** Trip legs / days priced inside a quote. */
@Entity('quote_items')
export class QuoteItem {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'quote_id', type: 'uuid' })
  quoteId: string;

  @ManyToOne(() => Quote, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'quote_id', foreignKeyConstraintName: 'fk_quote_items_quote_id' })
  quote: Relation<Quote>;

  @Column({ name: 'item_sequence', type: 'smallint' })
  itemSequence: number;

  @Column({ name: 'item_type', type: 'text' })
  itemType: QuoteItemItemType;

  @Column({ name: 'description', type: 'varchar', length: 300 })
  description: string;

  @Column({ name: 'distance_km', type: 'numeric', precision: 9, scale: 2, nullable: true })
  distanceKm: string | null;

  @Column({ name: 'duration_minutes', type: 'integer', nullable: true })
  durationMinutes: number | null;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

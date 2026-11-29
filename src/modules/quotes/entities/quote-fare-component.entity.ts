// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { QuoteFareComponentChargeStatus, QuoteFareComponentLineKind } from '../enums/quotes.enum';
import { PricingComponent } from '../../pricing/entities/pricing-component.entity';
import { Quote } from './quote.entity';
import { QuoteItem } from './quote-item.entity';
import { TaxRate } from '../../pricing/entities/tax-rate.entity';

/** Itemised fare lines of a quote (discounts negative). Sum is verified against quote totals at commit. */
@Entity('quote_fare_components')
export class QuoteFareComponent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'quote_id', type: 'uuid' })
  quoteId: string;

  @ManyToOne(() => Quote, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'quote_id', foreignKeyConstraintName: 'fk_quote_fare_components_quote_id' })
  quote: Relation<Quote>;

  @Column({ name: 'quote_item_id', type: 'uuid', nullable: true })
  quoteItemId: string | null;

  @ManyToOne(() => QuoteItem, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'quote_item_id', foreignKeyConstraintName: 'fk_quote_fare_components_quote_item_id' })
  quoteItem: Relation<QuoteItem> | null;

  @Column({ name: 'pricing_component_id', type: 'uuid' })
  pricingComponentId: string;

  @ManyToOne(() => PricingComponent, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'pricing_component_id', foreignKeyConstraintName: 'fk_quote_fare_components_pricing_component_id' })
  pricingComponent: Relation<PricingComponent>;

  @Column({ name: 'line_kind', type: 'text' })
  lineKind: QuoteFareComponentLineKind;

  @Column({ name: 'charge_status', type: 'text' })
  chargeStatus: QuoteFareComponentChargeStatus;

  @Column({ name: 'counts_toward_total', type: 'boolean' })
  countsTowardTotal: boolean;

  @Column({ name: 'description', type: 'varchar', length: 300 })
  description: string;

  @Column({ name: 'quantity', type: 'numeric', precision: 12, scale: 3 })
  quantity: string;

  @Column({ name: 'unit_amount_minor', type: 'bigint', transformer: bigintTransformer })
  unitAmountMinor: bigint;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'tax_rate_id', type: 'uuid', nullable: true })
  taxRateId: string | null;

  @ManyToOne(() => TaxRate, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'tax_rate_id', foreignKeyConstraintName: 'fk_quote_fare_components_tax_rate_id' })
  taxRate: Relation<TaxRate> | null;

  @Column({ name: 'tax_rate_bps', type: 'integer', nullable: true })
  taxRateBps: number | null;

  @Column({ name: 'line_order', type: 'smallint' })
  lineOrder: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

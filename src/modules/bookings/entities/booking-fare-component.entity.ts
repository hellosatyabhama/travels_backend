// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { BookingFareComponentChargeStatus, BookingFareComponentLineKind } from '../enums/bookings.enum';
import { Booking } from './booking.entity';
import { PricingComponent } from '../../pricing/entities/pricing-component.entity';
import { QuoteFareComponent } from '../../quotes/entities/quote-fare-component.entity';

/** Immutable fare snapshot lines copied from the accepted quote. */
@Entity('booking_fare_components')
export class BookingFareComponent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_booking_fare_components_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'pricing_component_id', type: 'uuid' })
  pricingComponentId: string;

  @ManyToOne(() => PricingComponent, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'pricing_component_id', foreignKeyConstraintName: 'fk_booking_fare_components_pricing_component_id' })
  pricingComponent: Relation<PricingComponent>;

  @Column({ name: 'source_quote_component_id', type: 'uuid', nullable: true })
  sourceQuoteComponentId: string | null;

  @ManyToOne(() => QuoteFareComponent, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'source_quote_component_id', foreignKeyConstraintName: 'fk_booking_fare_components_source_quote_component_id' })
  sourceQuoteComponent: Relation<QuoteFareComponent> | null;

  @Column({ name: 'line_kind', type: 'text' })
  lineKind: BookingFareComponentLineKind;

  @Column({ name: 'charge_status', type: 'text' })
  chargeStatus: BookingFareComponentChargeStatus;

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

  @Column({ name: 'tax_rate_bps', type: 'integer', nullable: true })
  taxRateBps: number | null;

  @Column({ name: 'line_order', type: 'smallint' })
  lineOrder: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { TaxRateStatus, TaxRateTaxType } from '../enums/pricing.enum';

/** Configurable tax rates with effective dating. No rates are seeded (tax treatment requires accounting confirmation). */
@Entity('tax_rates')
export class TaxRate {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 40 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 120 })
  name: string;

  @Column({ name: 'tax_type', type: 'text' })
  taxType: TaxRateTaxType;

  @Column({ name: 'rate_bps', type: 'integer' })
  rateBps: number;

  @Column({ name: 'hsn_sac_code', type: 'varchar', length: 8, nullable: true })
  hsnSacCode: string | null;

  @Column({ name: 'effective_from', type: 'date' })
  effectiveFrom: string;

  @Column({ name: 'effective_until', type: 'date', nullable: true })
  effectiveUntil: string | null;

  @Column({ name: 'status', type: 'text' })
  status: TaxRateStatus;

  @Column({ name: 'validity', type: 'daterange', insert: false, update: false })
  validity: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

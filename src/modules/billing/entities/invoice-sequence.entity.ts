// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';

/** Gap-free per-series, per-financial-year counters. Allocate with fn_next_invoice_number (row lock). */
@Entity('invoice_sequences')
export class InvoiceSequence {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'series_code', type: 'varchar', length: 20 })
  seriesCode: string;

  @Column({ name: 'financial_year', type: 'char', length: 7 })
  financialYear: string;

  @Column({ name: 'prefix', type: 'varchar', length: 20 })
  prefix: string;

  @Column({ name: 'next_value', type: 'bigint', transformer: bigintTransformer })
  nextValue: bigint;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

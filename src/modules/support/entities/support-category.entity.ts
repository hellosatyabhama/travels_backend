// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { SupportCategoryDefaultPriority, SupportCategoryStatus } from '../enums/support.enum';

/** Support ticket categories. Seeded reference data. */
@Entity('support_categories')
export class SupportCategory {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 60 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 120 })
  name: string;

  @Column({ name: 'default_priority', type: 'text' })
  defaultPriority: SupportCategoryDefaultPriority;

  @Column({ name: 'requires_booking', type: 'boolean' })
  requiresBooking: boolean;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @Column({ name: 'status', type: 'text' })
  status: SupportCategoryStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

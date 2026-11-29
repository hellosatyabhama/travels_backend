// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Country } from './country.entity';

/** States / union territories. */
@Entity('states')
export class State {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'country_id', type: 'uuid' })
  countryId: string;

  @ManyToOne(() => Country, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'country_id', foreignKeyConstraintName: 'fk_states_country_id' })
  country: Relation<Country>;

  @Column({ name: 'name', type: 'varchar', length: 100 })
  name: string;

  @Column({ name: 'code', type: 'varchar', length: 10, nullable: true })
  code: string | null;

  @Column({ name: 'gst_state_code', type: 'char', length: 2, nullable: true })
  gstStateCode: string | null;

  @Column({ name: 'is_active', type: 'boolean' })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { TravelPackage } from './travel-package.entity';

/** What a package includes. */
@Entity('package_inclusions')
export class PackageInclusion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'package_id', type: 'uuid' })
  packageId: string;

  @ManyToOne(() => TravelPackage, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'package_id', foreignKeyConstraintName: 'fk_package_inclusions_package_id' })
  package: Relation<TravelPackage>;

  @Column({ name: 'description', type: 'varchar', length: 300 })
  description: string;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

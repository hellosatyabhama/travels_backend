// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { StoredFile } from '../../uploads/entities/stored-file.entity';
import { Vehicle } from './vehicle.entity';

/** Vehicle photo gallery (Phase 11.9). AUTHORITATIVE primary-photo state: vehicles.primary_photo_file_id is a mirror written only by the sync trigger. */
@Entity('vehicle_photos')
export class VehiclePhoto {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'vehicle_id', type: 'uuid' })
  vehicleId: string;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_id', foreignKeyConstraintName: 'fk_vehicle_photos_vehicle_id' })
  vehicle: Relation<Vehicle>;

  @Column({ name: 'file_id', type: 'uuid' })
  fileId: string;

  @ManyToOne(() => StoredFile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'file_id', foreignKeyConstraintName: 'fk_vehicle_photos_file_id' })
  file: Relation<StoredFile>;

  @Column({ name: 'position', type: 'smallint' })
  position: number;

  @Column({ name: 'is_primary', type: 'boolean' })
  isPrimary: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

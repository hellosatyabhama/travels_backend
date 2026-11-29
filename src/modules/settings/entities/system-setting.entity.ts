// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { SystemSettingScope, SystemSettingValueType } from '../enums/settings.enum';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';

/** Typed configuration keys and feature flags. Application secrets are rejected by CHECK. */
@Entity('system_settings')
export class SystemSetting {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'setting_key', type: 'varchar', length: 120 })
  settingKey: string;

  @Column({ name: 'scope', type: 'text' })
  scope: SystemSettingScope;

  @Column({ name: 'service_area_id', type: 'uuid', nullable: true })
  serviceAreaId: string | null;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_system_settings_service_area_id' })
  serviceArea: Relation<ServiceArea> | null;

  @Column({ name: 'value_type', type: 'text' })
  valueType: SystemSettingValueType;

  @Column({ name: 'is_feature_flag', type: 'boolean' })
  isFeatureFlag: boolean;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

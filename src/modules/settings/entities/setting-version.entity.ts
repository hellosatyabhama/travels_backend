// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { SystemSetting } from './system-setting.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only effective-dated values of a setting. Non-overlapping validity per setting. */
@Entity('setting_versions')
export class SettingVersion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'setting_id', type: 'uuid' })
  settingId: string;

  @ManyToOne(() => SystemSetting, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'setting_id', foreignKeyConstraintName: 'fk_setting_versions_setting_id' })
  setting: Relation<SystemSetting>;

  @Column({ name: 'version_number', type: 'integer' })
  versionNumber: number;

  @Column({ name: 'value', type: 'jsonb' })
  value: Record<string, unknown>;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @Column({ name: 'effective_until', type: 'timestamptz', nullable: true })
  effectiveUntil: Date | null;

  @Column({ name: 'validity', type: 'tstzrange', insert: false, update: false })
  validity: string;

  @Column({ name: 'changed_by', type: 'uuid', nullable: true })
  changedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'changed_by', foreignKeyConstraintName: 'fk_setting_versions_changed_by' })
  changedByRef: Relation<User> | null;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

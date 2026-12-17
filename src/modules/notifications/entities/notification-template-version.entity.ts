// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { NotificationTemplateVersionStatus } from '../enums/notifications.enum';
import { NotificationTemplate } from './notification-template.entity';
import { User } from '../../users/entities/user.entity';

/** Localised, versioned template bodies. At most one published version per template and language. */
@Entity('notification_template_versions')
export class NotificationTemplateVersion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'template_id', type: 'uuid' })
  templateId: string;

  @ManyToOne(() => NotificationTemplate, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'template_id', foreignKeyConstraintName: 'fk_notification_template_versions_template_id' })
  template: Relation<NotificationTemplate>;

  @Column({ name: 'version_number', type: 'integer' })
  versionNumber: number;

  @Column({ name: 'language', type: 'varchar', length: 10 })
  language: string;

  @Column({ name: 'subject', type: 'varchar', length: 255, nullable: true })
  subject: string | null;

  @Column({ name: 'body', type: 'text' })
  body: string;

  @Column({ name: 'status', type: 'text' })
  status: NotificationTemplateVersionStatus;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @Column({ name: 'provider_template_ref', type: 'varchar', length: 150, nullable: true })
  providerTemplateRef: string | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_notification_template_versions_created_by' })
  createdByRef: Relation<User> | null;

  @Column({ name: 'published_by', type: 'uuid', nullable: true })
  publishedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'published_by', foreignKeyConstraintName: 'fk_notification_template_versions_published_by' })
  publishedByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { NotificationTemplateVersionStatus } from '../enums/notifications.enum';
import { NotificationTemplate } from './notification-template.entity';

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

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

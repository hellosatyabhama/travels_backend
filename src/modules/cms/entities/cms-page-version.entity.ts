// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { CmsPageVersionStatus } from '../enums/cms.enum';
import { CmsPage } from './cms-page.entity';
import { LegalDocument } from '../../consent/entities/legal-document.entity';
import { User } from '../../users/entities/user.entity';

/** Versioned page content. Policy pages may reference a legal document instead of duplicating text. */
@Entity('cms_page_versions')
export class CmsPageVersion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'page_id', type: 'uuid' })
  pageId: string;

  @ManyToOne(() => CmsPage, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'page_id', foreignKeyConstraintName: 'fk_cms_page_versions_page_id' })
  page: Relation<CmsPage>;

  @Column({ name: 'version_number', type: 'integer' })
  versionNumber: number;

  @Column({ name: 'language', type: 'varchar', length: 10 })
  language: string;

  @Column({ name: 'title', type: 'varchar', length: 200 })
  title: string;

  @Column({ name: 'body', type: 'text', nullable: true })
  body: string | null;

  @Column({ name: 'legal_document_id', type: 'uuid', nullable: true })
  legalDocumentId: string | null;

  @ManyToOne(() => LegalDocument, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'legal_document_id', foreignKeyConstraintName: 'fk_cms_page_versions_legal_document_id' })
  legalDocument: Relation<LegalDocument> | null;

  @Column({ name: 'status', type: 'text' })
  status: CmsPageVersionStatus;

  @Column({ name: 'seo', type: 'jsonb' })
  seo: Record<string, unknown>;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_cms_page_versions_created_by' })
  createdByRef: Relation<User> | null;

  @Column({ name: 'published_by', type: 'uuid', nullable: true })
  publishedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'published_by', foreignKeyConstraintName: 'fk_cms_page_versions_published_by' })
  publishedByRef: Relation<User> | null;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

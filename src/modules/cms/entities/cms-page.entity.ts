// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { CmsPagePageType, CmsPageStatus } from '../enums/cms.enum';

/** CMS page shells (slug + type). Content lives in versions. */
@Entity('cms_pages')
export class CmsPage {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'slug', type: 'varchar', length: 150 })
  slug: string;

  @Column({ name: 'page_type', type: 'text' })
  pageType: CmsPagePageType;

  @Column({ name: 'status', type: 'text' })
  status: CmsPageStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}

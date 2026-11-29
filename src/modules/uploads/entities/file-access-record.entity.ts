// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { FileAccessRecordAccessType } from '../enums/uploads.enum';
import { StoredFile } from './stored-file.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only log of access to stored files (no public paths are ever issued). */
@Entity('file_access_records')
export class FileAccessRecord {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'file_id', type: 'uuid' })
  fileId: string;

  @ManyToOne(() => StoredFile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'file_id', foreignKeyConstraintName: 'fk_file_access_records_file_id' })
  file: Relation<StoredFile>;

  @Column({ name: 'accessed_by', type: 'uuid', nullable: true })
  accessedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'accessed_by', foreignKeyConstraintName: 'fk_file_access_records_accessed_by' })
  accessedByRef: Relation<User> | null;

  @Column({ name: 'access_type', type: 'text' })
  accessType: FileAccessRecordAccessType;

  @Column({ name: 'ip_address', type: 'inet', nullable: true })
  ipAddress: string | null;

  @Column({ name: 'correlation_id', type: 'varchar', length: 100, nullable: true })
  correlationId: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}

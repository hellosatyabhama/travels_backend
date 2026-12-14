// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { StoredFileCategory, StoredFileScanStatus, StoredFileStorageProvider, StoredFileVerificationStatus } from '../enums/uploads.enum';
import { User } from '../../users/entities/user.entity';

/** Metadata for files held in private storage. Binary content is never stored in PostgreSQL. */
@Entity('stored_files')
export class StoredFile {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'storage_provider', type: 'text' })
  storageProvider: StoredFileStorageProvider;

  @Column({ name: 'storage_key', type: 'varchar', length: 500, select: false })
  storageKey: string;

  @Column({ name: 'original_filename', type: 'varchar', length: 255 })
  originalFilename: string;

  @Column({ name: 'mime_type', type: 'varchar', length: 150 })
  mimeType: string;

  @Column({ name: 'size_bytes', type: 'bigint', transformer: bigintTransformer })
  sizeBytes: bigint;

  @Column({ name: 'sha256', type: 'char', length: 64 })
  sha256: string;

  @Column({ name: 'category', type: 'text' })
  category: StoredFileCategory;

  @Column({ name: 'uploaded_by', type: 'uuid', nullable: true })
  uploadedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'uploaded_by', foreignKeyConstraintName: 'fk_stored_files_uploaded_by' })
  uploadedByRef: Relation<User> | null;

  @Column({ name: 'verification_status', type: 'text' })
  verificationStatus: StoredFileVerificationStatus;

  @Column({ name: 'scan_status', type: 'text' })
  scanStatus: StoredFileScanStatus;

  @Column({ name: 'retention_until', type: 'timestamptz', nullable: true })
  retentionUntil: Date | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'metadata', type: 'jsonb' })
  metadata: Record<string, unknown>;

  @Column({ name: 'scan_engine', type: 'varchar', length: 60, nullable: true })
  scanEngine: string | null;

  @Column({ name: 'scan_engine_version', type: 'varchar', length: 120, nullable: true })
  scanEngineVersion: string | null;

  @Column({ name: 'scanned_at', type: 'timestamptz', nullable: true })
  scannedAt: Date | null;

  @Column({ name: 'scanned_sha256', type: 'char', length: 64, nullable: true })
  scannedSha256: string | null;

  @Column({ name: 'scan_attempts', type: 'integer' })
  scanAttempts: number;

  @Column({ name: 'scan_next_attempt_at', type: 'timestamptz', nullable: true })
  scanNextAttemptAt: Date | null;

  @Column({ name: 'scan_lease_until', type: 'timestamptz', nullable: true })
  scanLeaseUntil: Date | null;

  @Column({ name: 'scan_failure_code', type: 'varchar', length: 60, nullable: true })
  scanFailureCode: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}

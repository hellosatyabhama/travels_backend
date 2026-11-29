// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { ConsentRecordAction, ConsentRecordSource } from '../enums/consent.enum';
import { LegalDocument } from './legal-document.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only consent grants and withdrawals against a specific legal document version. */
@Entity('consent_records')
export class ConsentRecord {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_consent_records_user_id' })
  user: Relation<User>;

  @Column({ name: 'legal_document_id', type: 'uuid' })
  legalDocumentId: string;

  @ManyToOne(() => LegalDocument, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'legal_document_id', foreignKeyConstraintName: 'fk_consent_records_legal_document_id' })
  legalDocument: Relation<LegalDocument>;

  @Column({ name: 'action', type: 'text' })
  action: ConsentRecordAction;

  @Column({ name: 'source', type: 'text' })
  source: ConsentRecordSource;

  @Column({ name: 'ip_address', type: 'inet', nullable: true })
  ipAddress: string | null;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}

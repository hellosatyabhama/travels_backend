// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Payout } from './payout.entity';

/** Replay protection and audit of payout provider callbacks/status polls: one row per provider event id. Only a hash of the payload is kept. */
@Entity('payout_provider_events')
export class PayoutProviderEvent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'provider', type: 'varchar', length: 40 })
  provider: string;

  @Column({ name: 'provider_event_id', type: 'varchar', length: 120 })
  providerEventId: string;

  @Column({ name: 'payout_id', type: 'uuid', nullable: true })
  payoutId: string | null;

  @ManyToOne(() => Payout, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'payout_id', foreignKeyConstraintName: 'fk_payout_provider_events_payout_id' })
  payout: Relation<Payout> | null;

  @Column({ name: 'event_type', type: 'varchar', length: 60 })
  eventType: string;

  @Column({ name: 'payload_sha256', type: 'char', length: 64 })
  payloadSha256: string;

  @Column({ name: 'outcome', type: 'varchar', length: 40 })
  outcome: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

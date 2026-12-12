import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { Job, Worker } from 'bullmq';
import { DataSource } from 'typeorm';
import { createHash } from 'node:crypto';
import { QueueNames } from '../../../jobs/queues/queue-names';
import { OutboxService } from '../../../infrastructure/outbox/outbox.service';
import { AuthConfig } from '../auth.config';
import { SecretBoxService } from '../crypto/secret-box.service';
import { Mailer } from './mailer';

export type AuthMailKind = 'email_verification' | 'password_reset';

export const AUTH_MAIL_EVENT = (k: AuthMailKind) => `auth.email.${k}`;

interface MailPayload {
  kind: AuthMailKind;
  userId: string;
  notificationId: string;
  emailBinding: string;
  tokenCiphertext: string;
  expiresAt: string;
}

const bind = (email: string) => createHash('sha256').update(email.toLowerCase()).digest('hex');

/** Removes the encrypted token from outbox payloads of this user/event type (bounded retention of secret material). */
export async function scrubTokens(m: EntityManager | DataSource, userId: string, eventType: string, outboxEventId?: string): Promise<void> {
  await m.query(
    `UPDATE outbox_events SET payload = payload - 'tokenCiphertext'
      WHERE aggregate_id = $1 AND event_type = $2 AND payload ? 'tokenCiphertext' AND ($3::uuid IS NULL OR id = $3)`,
    [userId, eventType, outboxEventId ?? null],
  );
}

/**
 * Persists an authentication email request atomically with the business change that caused it:
 *  - a `notifications` row (channel email, generic body, NO secret) for status/audit
 *  - an outbox event whose payload carries the token AES-GCM encrypted (aad = user id)
 * The plaintext token exists only in memory here and in the delivered message.
 */
@Injectable()
export class AuthMailQueue {
  constructor(private readonly outbox: OutboxService, private readonly box: SecretBoxService, private readonly cfg: AuthConfig) {}

  async enqueue(m: EntityManager, input: { kind: AuthMailKind; userId: string; email: string; token: string; expiresAt: Date }): Promise<void> {
    // A new token supersedes older ones: drop their (encrypted) token material from still-pending events.
    await scrubTokens(m, input.userId, AUTH_MAIL_EVENT(input.kind));
    const title = input.kind === 'email_verification' ? 'Verify your email address' : 'Reset your password';
    const rows = await m.query(
      `INSERT INTO notifications (user_id, event_type, channel, title, body, data, status)
       VALUES ($1, $2, 'email', $3, $4, $5::jsonb, 'pending') RETURNING id`,
      [input.userId, AUTH_MAIL_EVENT(input.kind), title, `${title} (message sent by email; contains no secrets here)`, JSON.stringify({ kind: input.kind })],
    );
    const payload: MailPayload = {
      kind: input.kind,
      userId: input.userId,
      notificationId: rows[0].id,
      emailBinding: bind(input.email),
      tokenCiphertext: this.box.encrypt(input.token, 'outbox-token', input.userId).value,
      expiresAt: input.expiresAt.toISOString(),
    };
    const event = await this.outbox.publish(m, { eventType: AUTH_MAIL_EVENT(input.kind), aggregateType: 'user', aggregateId: input.userId, payload: payload as unknown as Record<string, unknown> });
    await m.query(`UPDATE notifications SET outbox_event_id = $2 WHERE id = $1`, [rows[0].id, event.id]);
  }
}

/**
 * Consumes auth email jobs from the outbox queue and delivers them through the configured Mailer.
 * Uses its own Redis connection (BullMQ workers need maxRetriesPerRequest=null, unlike the producer).
 * Disable per process with AUTH_MAIL_WORKER_ENABLED=false.
 */
@Injectable()
export class AuthMailProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthMailProcessor.name);
  private worker?: Worker;

  constructor(private readonly ds: DataSource, private readonly box: SecretBoxService, private readonly mailer: Mailer, private readonly cfg: AuthConfig, private readonly config: ConfigService) {}

  onModuleInit(): void {
    if (!this.config.get<boolean>('AUTH_MAIL_WORKER_ENABLED', true)) return;
    this.worker = new Worker(QueueNames.OUTBOX, (job) => this.process(job), {
      prefix: 'sb-travels',
      concurrency: 2,
      connection: { host: this.config.getOrThrow<string>('REDIS_HOST'), port: this.config.get<number>('REDIS_PORT', 6380), maxRetriesPerRequest: null },
    });
    this.worker.on('error', () => this.logger.error('auth mail worker error'));
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }

  async process(job: Job<{ eventType: string; payload: MailPayload }>): Promise<void> {
    if (!job.data?.eventType?.startsWith('auth.email.')) return; // other outbox events are not ours
    try {
      await this.deliver(job.data.payload);
    } catch (e) {
      // Never propagate provider error text (may contain addresses); BullMQ stores failedReason in Redis.
      this.logger.error(`auth mail delivery failed kind=${job.data.payload?.kind} attempt=${job.attemptsMade + 1}`);
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) await this.scrubJob(job);
      void e;
      throw new Error('mail delivery failed');
    }
    await this.scrubJob(job);
  }

  /** Removes the token ciphertext from the retained BullMQ job data. */
  private async scrubJob(job: Job<{ eventType: string; payload: MailPayload }>): Promise<void> {
    const { tokenCiphertext: _t, ...rest } = job.data.payload as MailPayload;
    await job.updateData({ ...job.data, payload: rest as unknown as MailPayload }).catch(() => undefined);
  }

  /** Exposed for tests and for synchronous drains. Throws on delivery failure so BullMQ retries. At-least-once: a crash after send but before the status update may repeat one mail. */
  async deliver(p: MailPayload): Promise<void> {
    const note = (await this.ds.query(`SELECT status, outbox_event_id FROM notifications WHERE id = $1`, [p.notificationId]))[0] as { status: string; outbox_event_id: string | null } | undefined;
    const done = async (status: 'cancelled' | 'sent') => {
      await this.ds.query(`UPDATE notifications SET status = $2, ${status === 'sent' ? 'sent_at = now(),' : ''} updated_at = now() WHERE id = $1 AND status = 'pending'`, [p.notificationId, status]);
      await scrubTokens(this.ds, p.userId, AUTH_MAIL_EVENT(p.kind), note?.outbox_event_id ?? undefined);
    };
    if (!note || note.status !== 'pending') return; // duplicate delivery / cancelled / superseded: send nothing
    const user = (await this.ds.query(`SELECT email, status, email_verified_at FROM users WHERE id = $1 AND deleted_at IS NULL`, [p.userId]))[0] as { email: string | null; status: string; email_verified_at: Date | null } | undefined;
    if (!p.tokenCiphertext || !user?.email || bind(user.email) !== p.emailBinding || new Date(p.expiresAt) <= new Date()) {
      await done('cancelled');
      return;
    }
    const token = this.box.decrypt(p.tokenCiphertext, 'outbox-token', p.userId);
    const base = this.cfg.emailLinkBaseUrl; // configuration only: never derived from request Host/X-Forwarded-* headers
    const path = p.kind === 'email_verification' ? 'verify-email' : 'reset-password';
    const link = base ? `${base}/${path}?token=${encodeURIComponent(token)}` : null;
    const minutes = Math.round((new Date(p.expiresAt).getTime() - Date.now()) / 60000);
    const text = p.kind === 'email_verification'
      ? `Confirm your email address for SB Travels.\n\n${link ?? `Verification code: ${token}`}\n\nThis link expires in about ${minutes} minutes. If you did not request this, ignore this message.`
      : `A password reset was requested for your SB Travels account.\n\n${link ?? `Reset code: ${token}`}\n\nThis link expires in about ${minutes} minutes. If you did not request it, ignore this message; your password is unchanged.`;
    await this.mailer.send({ to: user.email, subject: p.kind === 'email_verification' ? 'Verify your email address' : 'Reset your password', text });
    await done('sent');
    this.logger.log(`auth mail delivered kind=${p.kind}`);
  }
}

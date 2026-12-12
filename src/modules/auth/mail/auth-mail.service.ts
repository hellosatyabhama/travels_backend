import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { Job } from 'bullmq';
import { DataSource } from 'typeorm';
import { createHash } from 'node:crypto';
import { OutboxService } from '../../../infrastructure/outbox/outbox.service';
import { OutboxConsumerRegistry, UnroutableOutboxEventError } from '../../../infrastructure/outbox/outbox-consumers';
import { AuthConfig } from '../auth.config';
import { SecretBoxService } from '../crypto/secret-box.service';
import { Mailer } from './mailer';

export type AuthMailKind = 'email_verification' | 'password_reset' | 'email_change_confirm' | 'email_change_notice' | 'email_changed_notice';
const TOKEN_KINDS: AuthMailKind[] = ['email_verification', 'password_reset', 'email_change_confirm'];
/** Kinds whose recipient is NOT the account's current address, so the (encrypted) recipient travels with the event. */
const RECIPIENT_KINDS: AuthMailKind[] = ['email_change_confirm', 'email_change_notice', 'email_changed_notice'];
const TITLES: Record<AuthMailKind, string> = {
  email_verification: 'Verify your email address',
  password_reset: 'Reset your password',
  email_change_confirm: 'Confirm your new email address',
  email_change_notice: 'An email address change was requested',
  email_changed_notice: 'Your account email address was changed',
};

export const AUTH_MAIL_EVENT = (k: AuthMailKind) => `auth.email.${k}`;

interface MailPayload {
  kind: AuthMailKind;
  userId: string;
  notificationId: string;
  emailBinding: string;
  tokenCiphertext?: string;
  recipientCiphertext?: string;
  expiresAt: string;
}

const bind = (email: string) => createHash('sha256').update(email.toLowerCase()).digest('hex');

/** Removes the encrypted token from outbox payloads of this user/event type (bounded retention of secret material). */
export async function scrubTokens(m: EntityManager | DataSource, userId: string, eventType: string, outboxEventId?: string): Promise<void> {
  await m.query(
    `UPDATE outbox_events SET payload = payload - 'tokenCiphertext' - 'recipientCiphertext'
      WHERE aggregate_id = $1 AND event_type = $2 AND (payload ? 'tokenCiphertext' OR payload ? 'recipientCiphertext') AND ($3::uuid IS NULL OR id = $3)`,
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

  async enqueue(m: EntityManager, input: { kind: AuthMailKind; userId: string; email: string; token?: string; expiresAt: Date }): Promise<void> {
    // A new token supersedes older ones: drop their (encrypted) token material from still-pending events.
    // Notices carry no token and never supersede each other.
    if (TOKEN_KINDS.includes(input.kind)) await scrubTokens(m, input.userId, AUTH_MAIL_EVENT(input.kind));
    const title = TITLES[input.kind];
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
      ...(input.token ? { tokenCiphertext: this.box.encrypt(input.token, 'outbox-token', input.userId).value } : {}),
      ...(RECIPIENT_KINDS.includes(input.kind) ? { recipientCiphertext: this.box.encrypt(input.email, 'outbox-token', input.userId).value } : {}),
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
export class AuthMailProcessor implements OnModuleInit {
  private readonly logger = new Logger(AuthMailProcessor.name);

  constructor(
    private readonly ds: DataSource, private readonly box: SecretBoxService, private readonly mailer: Mailer, private readonly cfg: AuthConfig,
    private readonly config: ConfigService, private readonly registry: OutboxConsumerRegistry,
  ) {}

  /** Declares the event types (always) and whether this process runs the worker (AUTH_MAIL_WORKER_ENABLED). */
  onModuleInit(): void {
    this.registry.register({
      name: 'auth-mail',
      eventTypes: (Object.keys(TITLES) as AuthMailKind[]).map(AUTH_MAIL_EVENT),
      enabled: String(this.config.get('AUTH_MAIL_WORKER_ENABLED', true)) !== 'false',
      handle: (job) => this.process(job as unknown as Job<{ eventType: string; payload: MailPayload }>),
    });
  }

  async process(job: Job<{ eventType: string; payload: MailPayload }>): Promise<void> {
    // Never complete a job that is not ours: that would silently discard another module's event. The router only sends us ours.
    if (!job.data?.eventType?.startsWith('auth.email.')) throw new UnroutableOutboxEventError(String(job.data?.eventType));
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
    const { tokenCiphertext: _t, recipientCiphertext: _r, ...rest } = job.data.payload as MailPayload;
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
    const expired = new Date(p.expiresAt) <= new Date();
    const needsToken = TOKEN_KINDS.includes(p.kind);
    let to: string | null = null;
    if (!user || expired || (needsToken && !p.tokenCiphertext)) {
      to = null;
    } else if (RECIPIENT_KINDS.includes(p.kind)) {
      to = p.recipientCiphertext ? this.box.decrypt(p.recipientCiphertext, 'outbox-token', p.userId) : null;
      if (to && bind(to) !== p.emailBinding) to = null;
      if (to && p.kind === 'email_change_confirm') {
        // Only deliverable while that exact request is still the account's pending (unconsumed, unexpired) one.
        const pending = (await this.ds.query(`SELECT new_email::text AS new_email FROM email_change_requests WHERE user_id = $1 AND consumed_at IS NULL AND expires_at > now()`, [p.userId]))[0];
        if (!pending || bind(pending.new_email) !== p.emailBinding) to = null;
      }
    } else if (user.email && bind(user.email) === p.emailBinding) {
      to = user.email;
    }
    if (!to) {
      await done('cancelled');
      return;
    }
    const token = needsToken ? this.box.decrypt(p.tokenCiphertext!, 'outbox-token', p.userId) : null;
    const base = this.cfg.emailLinkBaseUrl; // configuration only: never derived from request Host/X-Forwarded-* headers
    const path = p.kind === 'email_verification' ? 'verify-email' : p.kind === 'password_reset' ? 'reset-password' : 'confirm-email-change';
    const link = base && token ? `${base}/${path}?token=${encodeURIComponent(token)}` : null;
    const minutes = Math.round((new Date(p.expiresAt).getTime() - Date.now()) / 60000);
    const TEXT: Record<AuthMailKind, string> = {
      email_verification: `Confirm your email address for SB Travels.\n\n${link ?? `Verification code: ${token}`}\n\nThis link expires in about ${minutes} minutes. If you did not request this, ignore this message.`,
      password_reset: `A password reset was requested for your SB Travels account.\n\n${link ?? `Reset code: ${token}`}\n\nThis link expires in about ${minutes} minutes. If you did not request it, ignore this message; your password is unchanged.`,
      email_change_confirm: `Someone asked to use this address as the sign-in email of an SB Travels account.\n\n${link ?? `Confirmation code: ${token}`}\n\nThis link expires in about ${minutes} minutes. If you did not request this, ignore this message; nothing changes unless the link is used.`,
      email_change_notice: 'A request was made to change the email address of your SB Travels account. Nothing has changed yet. If this was not you, change your password now and contact support.',
      email_changed_notice: 'The email address of your SB Travels account was changed and all devices were signed out. If this was not you, contact support immediately.',
    };
    await this.mailer.send({ to, subject: TITLES[p.kind], text: TEXT[p.kind] });
    await done('sent');
    this.logger.log(`auth mail delivered kind=${p.kind}`);
  }
}

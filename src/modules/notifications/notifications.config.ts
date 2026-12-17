import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Channel } from './core/types';

/**
 * Phase 17 configuration, read from validated environment variables (bounds in src/config/env.validation.ts). Retry numbers are TECHNICAL defaults, not
 * business policy: 5 attempts with 30 s doubling backoff (capped at 1 h, +-20 % jitter) rides out a provider blip or a short outage without hammering the
 * provider, and then stops. No notification expiry is defined here because none has been approved.
 * Fail closed: a provider that is 'none' (the default) is never called, and a worker flag only starts a worker, it never enables a provider.
 */
@Injectable()
export class NotificationsConfig {
  constructor(private readonly c: ConfigService) {}
  private n(key: string, d: number): number { const v = Number(this.c.get(key)); return Number.isFinite(v) ? v : d; }
  private b(key: string): boolean { const v = this.c.get(key); return v === true || v === 'true'; }
  private s(key: string, d: string): string { const v = this.c.get(key); return typeof v === 'string' && v ? v : d; }

  get orchestratorEnabled() { return this.b('NOTIFICATION_ORCHESTRATOR_ENABLED'); }
  /** Activation watermark: outbox events created before this instant are never orchestrated. Null (= nothing is orchestrated) unless configured. */
  get eventsSince(): Date | null { const v = this.s('NOTIFICATION_EVENTS_SINCE', ''); const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; }
  get scanLagSeconds() { return this.n('NOTIFICATION_SCAN_LAG_SECONDS', 3600); }
  get orchestratorBatch() { return this.n('NOTIFICATION_ORCHESTRATOR_BATCH', 20); }
  get eventMaxAttempts() { return this.n('NOTIFICATION_EVENT_MAX_ATTEMPTS', 6); }
  get socketEnabled() { return this.b('NOTIFICATION_SOCKET_ENABLED'); }
  get socketMaxConnectionsPerUser() { return this.n('NOTIFICATION_SOCKET_MAX_CONNECTIONS_PER_USER', 5); }
  get socketRevalidateSeconds() { return this.n('NOTIFICATION_SOCKET_REVALIDATE_SECONDS', 30); }
  get recoveryEnabled() { return this.b('NOTIFICATION_RECOVERY_WORKER_ENABLED'); }
  get recoveryIntervalSeconds() { return this.n('NOTIFICATION_RECOVERY_INTERVAL_SECONDS', 60); }
  get externalDefaultAllow() { return this.b('NOTIFICATION_EXTERNAL_DEFAULT_ALLOW'); }
  get maxAttempts() { return this.n('NOTIFICATION_MAX_ATTEMPTS', 5); }
  get backoffBaseMs() { return this.n('NOTIFICATION_BACKOFF_BASE_MS', 30000); }
  get backoffMaxMs() { return this.n('NOTIFICATION_BACKOFF_MAX_MS', 3600000); }
  get leaseSeconds() { return this.n('NOTIFICATION_LEASE_SECONDS', 120); }
  get providerTimeoutMs() { return this.n('NOTIFICATION_PROVIDER_TIMEOUT_MS', 15000); }
  get workerConcurrency() { return this.n('NOTIFICATION_WORKER_CONCURRENCY', 5); }
  get adminRetryMax() { return this.n('NOTIFICATION_ADMIN_RETRY_MAX', 3); }

  provider(channel: Exclude<Channel, 'in_app'>): 'none' | 'mock' | 'smtp' {
    return this.s(`NOTIFICATION_${channel.toUpperCase()}_PROVIDER`, 'none') as 'none' | 'mock' | 'smtp';
  }
  workerEnabled(channel: Exclude<Channel, 'in_app'>): boolean { return this.b(`NOTIFICATION_${channel.toUpperCase()}_WORKER_ENABLED`); }
}

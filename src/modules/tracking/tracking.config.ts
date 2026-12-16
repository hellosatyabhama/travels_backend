import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Phase 16 configuration, read once per call from validated environment variables (src/config/env.validation.ts holds the bounds). These are
 * TECHNICAL safeguards, not business policy: the reporting cadence the business wants is deliberately not hard-coded anywhere.
 * Live collection is OFF unless TRACKING_ENABLED=true, and even then a driver cannot start sharing without a published location-consent notice.
 */
@Injectable()
export class TrackingConfig {
  constructor(private readonly c: ConfigService) {}
  private n(key: string, d: number): number { const v = Number(this.c.get(key)); return Number.isFinite(v) ? v : d; }
  private b(key: string): boolean { const v = this.c.get(key); return v === true || v === 'true'; }

  get enabled() { return this.b('TRACKING_ENABLED'); }
  get maxBatch() { return this.n('TRACKING_MAX_BATCH', 50); }
  get maxEventAgeSeconds() { return this.n('TRACKING_MAX_EVENT_AGE_SECONDS', 21600); }
  get futureToleranceSeconds() { return this.n('TRACKING_FUTURE_TOLERANCE_SECONDS', 30); }
  get staleAfterSeconds() { return this.n('TRACKING_STALE_AFTER_SECONDS', 60); }
  get cacheTtlSeconds() { return this.n('TRACKING_CACHE_TTL_SECONDS', 300); }
  get ingestRequestsPerMinute() { return this.n('TRACKING_INGEST_REQUESTS_PER_MINUTE', 60); }
  get lowAccuracyM() { return this.n('TRACKING_LOW_ACCURACY_M', 100); }
  get maxPlausibleSpeedMps() { return this.n('TRACKING_MAX_PLAUSIBLE_SPEED_MPS', 70); }
  get socketMaxConnectionsPerUser() { return this.n('TRACKING_SOCKET_MAX_CONNECTIONS_PER_USER', 3); }
  get socketMaxSubscriptions() { return this.n('TRACKING_SOCKET_MAX_SUBSCRIPTIONS', 5); }
  get socketSubscribesPerMinute() { return this.n('TRACKING_SOCKET_SUBSCRIBES_PER_MINUTE', 10); }
  get socketRevalidateSeconds() { return this.n('TRACKING_SOCKET_REVALIDATE_SECONDS', 30); }
  get historyMaxWindowMinutes() { return this.n('TRACKING_HISTORY_MAX_WINDOW_MINUTES', 1440); }
  get historyMaxPoints() { return this.n('TRACKING_HISTORY_MAX_POINTS', 500); }
  get partitionMinAheadMonths() { return this.n('TRACKING_PARTITION_MIN_AHEAD_MONTHS', 1); }
  get partitionMonthsAhead() { return this.n('TRACKING_PARTITION_MONTHS_AHEAD', 3); }
  get partitionWorkerEnabled() { return this.b('TRACKING_PARTITION_WORKER_ENABLED'); }
  get partitionCheckIntervalMinutes() { return this.n('TRACKING_PARTITION_CHECK_INTERVAL_MINUTES', 1440); }
}

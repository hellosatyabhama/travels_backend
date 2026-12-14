import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { returnedRows } from '../../auth/crypto/db-rows';
import { DataSource } from 'typeorm';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { addHistory } from '../bookings/booking-support';

export interface HoldExpiryReport { skipped?: 'locked' | 'stopping'; holdsExpired: number; bookingsExpired: number; changeRequestsExpired: number; promotionsReleased: number; errors: number }
const LOCK = 'booking_hold_expiry';

/**
 * Persists the expiry of lapsed inventory holds. CORRECTNESS NEVER DEPENDS ON THIS JOB: the allocation function and the evaluator ignore a
 * hold the moment its expires_at passes, and confirmation refuses a lapsed hold, so stale holds can never block or oversell inventory even
 * if the job has never run. The job only records the consequence: hold -> expired; a booking still awaiting payment -> expired (its reserved
 * promotion use is released); a pending reschedule -> expired. A confirmed booking, a converted hold and another booking's inventory are never touched.
 * Disabled by default. One advisory lock allows a single run across instances; each run is bounded by BOOKING_HOLD_EXPIRY_BATCH; repeating a
 * run is harmless. Locks are taken booking first, then hold (the global order), so it cannot deadlock with cancellation or confirmation.
 */
@Injectable()
export class HoldExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HoldExpiryService.name);
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private running?: Promise<HoldExpiryReport>;

  constructor(private readonly ds: DataSource, private readonly config: ConfigService, private readonly audit: FleetAuditService) {}

  private opt() {
    return {
      enabled: this.config.get('BOOKING_HOLD_EXPIRY_ENABLED') === true || this.config.get('BOOKING_HOLD_EXPIRY_ENABLED') === 'true',
      intervalMinutes: Math.max(1, Number(this.config.get('BOOKING_HOLD_EXPIRY_INTERVAL_MINUTES')) || 5),
      batch: Math.max(1, Number(this.config.get('BOOKING_HOLD_EXPIRY_BATCH')) || 100),
    };
  }

  onModuleInit(): void {
    const o = this.opt();
    if (!o.enabled) return;
    this.timer = setInterval(() => { void this.tick(); }, o.intervalMinutes * 60_000);
    this.timer.unref();
    this.logger.log(`booking hold expiry scheduled every ${o.intervalMinutes} min (batch ${o.batch})`);
  }
  async onModuleDestroy(): Promise<void> { this.stopping = true; if (this.timer) clearInterval(this.timer); await this.running?.catch(() => undefined); }

  async tick(): Promise<HoldExpiryReport | null> {
    if (this.stopping || this.running) return null;
    this.running = this.runOnce();
    try { return await this.running; } catch { this.logger.error('booking hold expiry failed'); return null; } finally { this.running = undefined; }
  }

  async runOnce(over: Partial<{ batch: number }> = {}): Promise<HoldExpiryReport> {
    const r: HoldExpiryReport = { holdsExpired: 0, bookingsExpired: 0, changeRequestsExpired: 0, promotionsReleased: 0, errors: 0 };
    if (this.stopping) return { ...r, skipped: 'stopping' };
    const batch = over.batch ?? this.opt().batch;
    const qr = this.ds.createQueryRunner();
    await qr.connect();
    try {
      if ((await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [LOCK]))[0]?.ok !== true) return { ...r, skipped: 'locked' };
      try {
        const due: any[] = await this.ds.query(`SELECT id, booking_id FROM inventory_holds WHERE status = 'active' AND expires_at <= now() ORDER BY expires_at, id LIMIT $1`, [batch]);
        for (const h of due) {
          if (this.stopping) break;
          try { await this.expireOne(h.id, h.booking_id, r); } catch { r.errors++; }
        }
      } finally { await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [LOCK]); }
    } finally { await qr.release(); }
    if (r.holdsExpired) this.logger.log(`booking hold expiry: holds ${r.holdsExpired}, bookings ${r.bookingsExpired}, changes ${r.changeRequestsExpired}, promotions ${r.promotionsReleased}`);
    return r;
  }

  private async expireOne(holdId: string, bookingId: string, r: HoldExpiryReport): Promise<void> {
    await this.ds.transaction(async (m) => {
      const b = (await m.query(`SELECT id, booking_status, booking_number FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId]))[0];
      const h = (await m.query(`SELECT id, status, expires_at, change_request_id FROM inventory_holds WHERE id = $1 FOR UPDATE`, [holdId]))[0];
      if (!b || !h || h.status !== 'active' || new Date(h.expires_at) > new Date()) return; // converted, released or renewed since the scan
      await m.query(`UPDATE inventory_holds SET status = 'expired', released_at = now() WHERE id = $1`, [holdId]);
      r.holdsExpired++;
      if (h.change_request_id) {
        const c = returnedRows(await m.query(`UPDATE booking_change_requests SET status = 'expired', version = version + 1 WHERE id = $1 AND status IN ('quoted','pending_payment','pending_approval','approved') RETURNING id`, [h.change_request_id]));
        if (c.length) {
          await m.query(`INSERT INTO booking_change_history (change_request_id, from_status, to_status, actor_type, reason) VALUES ($1,NULL,'expired','system','hold expired before the change was completed')`, [h.change_request_id]);
          await this.audit.record(m, { action: 'booking.reschedule_expired', actorUserId: null, entityType: 'booking', entityId: bookingId, after: { changeRequestId: h.change_request_id } });
          r.changeRequestsExpired++;
        }
        return;
      }
      if (b.booking_status === 'pending_payment') {
        await m.query(`UPDATE bookings SET booking_status = 'expired', version = version + 1 WHERE id = $1`, [bookingId]);
        const p = returnedRows(await m.query(`UPDATE promotion_redemptions SET status = 'released' WHERE booking_id = $1 AND status = 'reserved' RETURNING id`, [bookingId]));
        r.promotionsReleased += p.length;
        await addHistory(m, bookingId, 'pending_payment', 'expired', 'system', null, 'inventory hold expired before payment');
        await this.audit.record(m, { action: 'booking.expired', actorUserId: null, entityType: 'booking', entityId: bookingId, before: { status: 'pending_payment' }, after: { status: 'expired' } });
        await this.audit.publish(m, 'booking.expired', 'booking', bookingId, { bookingNumber: b.booking_number, releasedPromotion: p.length > 0 });
        r.bookingsExpired++;
      }
    });
  }
}

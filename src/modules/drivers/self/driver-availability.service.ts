import { ConflictException, ForbiddenException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { DocumentConfig } from '../../documents/document.config';
import { DriverEligibilityService } from '../../fleet/drivers/driver-eligibility.service';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import type { DriverAvailabilityDto, SetAvailabilityDto } from './driver-availability.dto';

const hhmm = (t: string): string => t.slice(0, 5);

/**
 * Phase 11.19: the driver's own availability switch and weekly working windows.
 *  - Going online is gated by the LIVE eligibility evaluation (never the cached flag): 409 DRIVER_NOT_APPROVED, DOCUMENT_EXPIRED (listing the
 *    documents) or DRIVER_NOT_ELIGIBLE (listing the blockers). Going offline is always allowed.
 *  - Losing eligibility switches the driver offline (DriverEligibilityService.recompute); regaining it does NOT switch the driver back online.
 *  - Changing availability never cancels or alters an assignment or a booking; it is an input to dispatch, not a commitment.
 */
@Injectable()
export class DriverAvailabilityService {
  constructor(private readonly ds: DataSource, private readonly eligibility: DriverEligibilityService, private readonly audit: FleetAuditService, private readonly cfg: DocumentConfig) {}

  async get(p: AuthPrincipal): Promise<DriverAvailabilityDto> { return this.view(this.ds, await this.driverId(p, this.ds)); }

  async set(p: AuthPrincipal, dto: SetAvailabilityDto, ctx: ClientContext): Promise<DriverAvailabilityDto> {
    if (dto.status === undefined && dto.windows === undefined) throw new UnprocessableEntityException({ message: 'NO_CHANGES: nothing to update', code: 'NO_CHANGES' });
    if (dto.windows) this.validateWindows(dto.windows);
    try {
      return await this.ds.transaction(async (m) => {
        const id = await this.driverId(p, m);
        const d = (await m.query(`SELECT approval_status, availability_status FROM driver_profiles WHERE id = $1 FOR UPDATE`, [id]))[0];
        const goingOnline = dto.status === 'online';
        const changesSomethingElse = dto.windows !== undefined || goingOnline;
        if (changesSomethingElse && d.approval_status !== 'approved') {
          throw new ConflictException({ message: 'DRIVER_NOT_APPROVED: availability can be set once the driver is approved', code: 'DRIVER_NOT_APPROVED' });
        }
        if (goingOnline) await this.assertCanGoOnline(m, id);
        const today = this.cfg.today();
        if (dto.windows !== undefined) {
          await m.query(`DELETE FROM driver_availability WHERE driver_id = $1 AND valid_from >= $2::date`, [id, today]);
          await m.query(`UPDATE driver_availability SET valid_until = ($2::date - 1) WHERE driver_id = $1 AND valid_from < $2::date AND (valid_until IS NULL OR valid_until >= $2::date)`, [id, today]);
          for (const w of dto.windows) {
            await m.query(`INSERT INTO driver_availability (driver_id, day_of_week, start_time, end_time, valid_from) VALUES ($1,$2,$3::time,$4::time,$5::date)`, [id, w.dayOfWeek, w.startTime, w.endTime === '24:00' ? '24:00:00' : w.endTime, today]);
          }
        }
        if (dto.status !== undefined && dto.status !== d.availability_status) {
          await m.query(`UPDATE driver_profiles SET availability_status = $2 WHERE id = $1`, [id, dto.status]);
          await m.query(`INSERT INTO driver_status_history (driver_id, status_type, from_status, to_status, reason, changed_by) VALUES ($1,'availability',$2,$3,'driver request',$4)`, [id, d.availability_status, dto.status, p.userId]);
        }
        const statusChanged = dto.status !== undefined && dto.status !== d.availability_status;
        if (statusChanged || dto.windows !== undefined) {
          await this.audit.record(m, { action: 'fleet.driver.availability_changed', actorUserId: p.userId, entityType: 'driver_profile', entityId: id,
            before: { availabilityStatus: d.availability_status }, after: { availabilityStatus: dto.status ?? d.availability_status, windowsReplaced: dto.windows !== undefined, windowCount: dto.windows?.length ?? null }, ctx });
          await this.audit.publish(m, 'fleet.driver.availability_changed', 'driver_profile', id, { driverId: id, status: dto.status ?? d.availability_status, windowsReplaced: dto.windows !== undefined });
        }
        return this.view(m, id);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  private validateWindows(ws: SetAvailabilityDto['windows'] & object): void {
    const seen = new Set<number>();
    for (const w of ws) {
      if (seen.has(w.dayOfWeek)) throw new UnprocessableEntityException({ message: `WINDOW_DUPLICATE_DAY: at most one window per weekday (day ${w.dayOfWeek})`, code: 'WINDOW_DUPLICATE_DAY' });
      seen.add(w.dayOfWeek);
      const end = w.endTime === '24:00' ? '24:00' : w.endTime;
      if (!(end > w.startTime)) throw new UnprocessableEntityException({ message: `WINDOW_ORDER_INVALID: endTime must be after startTime (day ${w.dayOfWeek})`, code: 'WINDOW_ORDER_INVALID' });
    }
  }

  private async assertCanGoOnline(m: EntityManager, driverId: string): Promise<void> {
    const ev = await this.eligibility.evaluate(m, driverId);
    if (ev.eligible) return;
    if (ev.blockers.includes('DRIVER_NOT_APPROVED')) throw new ConflictException({ message: 'DRIVER_NOT_APPROVED: the driver is not approved', code: 'DRIVER_NOT_APPROVED' });
    const docs = await this.eligibility.blockingDocuments(m, driverId);
    const expired = docs.filter((x) => x.reason === 'expired');
    if (expired.length) throw new ConflictException({ message: `DOCUMENT_EXPIRED: ${expired.map((x) => x.code).join(', ')}`, code: 'DOCUMENT_EXPIRED' });
    throw new ConflictException({ message: `DRIVER_NOT_ELIGIBLE: ${ev.blockers.join(', ')}${docs.length ? ` (documents: ${docs.map((x) => `${x.code} ${x.reason}`).join(', ')})` : ''}`, code: 'DRIVER_NOT_ELIGIBLE' });
  }

  private async driverId(p: AuthPrincipal, m: EntityManager | DataSource): Promise<string> {
    const r = (await m.query(`SELECT id FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [p.userId]))[0];
    if (!r) throw new ForbiddenException({ message: 'A driver profile is required', code: 'DRIVER_PROFILE_REQUIRED' });
    return r.id;
  }

  private async view(m: EntityManager | DataSource, id: string): Promise<DriverAvailabilityDto> {
    const today = this.cfg.today();
    const st = (await m.query(`SELECT availability_status FROM driver_profiles WHERE id = $1`, [id]))[0];
    const windows = await m.query(
      `SELECT day_of_week, start_time::text AS start_time, end_time::text AS end_time FROM driver_availability WHERE driver_id = $1 AND validity @> $2::date ORDER BY day_of_week`, [id, today]);
    const ev = await this.eligibility.evaluate(m, id);
    return {
      status: st.availability_status,
      windows: windows.map((w: any) => ({ dayOfWeek: w.day_of_week, startTime: hhmm(w.start_time), endTime: hhmm(w.end_time) })),
      canGoOnline: ev.eligible, blockers: ev.blockers, blockingDocuments: ev.eligible ? [] : await this.eligibility.blockingDocuments(m, id),
    };
  }
}

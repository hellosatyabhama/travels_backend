import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { SessionService } from '../../auth/services/session.service';
import { ADMIN_TRANSITIONS, CustomerStatusAction, STATUS_TO_PROFILE_STATUS } from '../customer.constants';
import { CustomerAuditService } from '../customer-audit.service';
import { CustomerContextService } from '../customer-context.service';
import type { AdminStatusResultDto, DeactivationResultDto, DeletionRequestDto } from '../dto/customer.dto';

const DELETION_NOTE = 'A request was recorded. No data is erased automatically: erasure follows legal retention rules that staff must review.';

/**
 * Account lifecycle. Four different things, never interchangeable:
 *  - deactivation: the customer ends their own access (users.status = disabled, profile closed). Reversible by staff only.
 *  - suspension:   staff restrict access (users.status = suspended, profile restricted). Reversible by staff.
 *  - deletion request: a recorded request (account_deletion_requests). Nothing is deleted by this phase.
 *  - erasure:      not implemented. It depends on booking/payment retention rules that are not yet decided.
 * Historical bookings, payments, invoices and audit rows are never touched by any of these.
 *
 * Lock order (document and keep): users -> customer_profiles -> child rows. Address/contact/consent code takes only the
 * profile lock, so it can never form a cycle with this code.
 */
@Injectable()
export class CustomerLifecycleService {
  constructor(
    private readonly ds: DataSource,
    private readonly ctxSvc: CustomerContextService,
    private readonly audit: CustomerAuditService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Why an account cannot be deactivated right now (PROVISIONAL business rules, see docs/customers/account-lifecycle.md).
   * Statuses are the ones the schema defines; a booking in a TERMINAL state never blocks by itself:
   *   booking_status  non-terminal: draft | awaiting_confirmation | confirmed (pending_payment is its own rule)
   *                   terminal:     completed | cancelled | expired | no_show
   *   refunds.status  in flight:    requested | approved | processing     (terminal: rejected | succeeded | failed)
   *   payment_status  refund owed:  refund_pending                        (settled: paid | partially_refunded | refunded)
   *   unpaid balance: a COMPLETED or NO_SHOW trip that is unpaid | partially_paid
   *   pending changes: a reschedule still quoted | pending_payment | pending_approval | approved (Phase 13)
   * Bookings are never cancelled on the customer's behalf. Phase 13 keeps pending_payment as a blocker: such a booking lapses on its own when its hold expires.
   */
  async blockers(m: EntityManager | DataSource, customerId: string): Promise<string[]> {
    const r = (await m.query(
      `SELECT
         EXISTS (SELECT 1 FROM bookings WHERE customer_id = $1 AND booking_status IN ('draft','awaiting_confirmation','confirmed')) AS active_bookings,
         EXISTS (SELECT 1 FROM bookings WHERE customer_id = $1 AND booking_status = 'pending_payment') AS awaiting_payment,
         EXISTS (SELECT 1 FROM booking_change_requests cr JOIN bookings b ON b.id = cr.booking_id WHERE b.customer_id = $1 AND cr.status IN ('quoted','pending_payment','pending_approval','approved')) AS pending_changes,
         EXISTS (SELECT 1 FROM refunds rf JOIN bookings b ON b.id = rf.booking_id WHERE b.customer_id = $1 AND rf.status IN ('requested','approved','processing'))
           OR EXISTS (SELECT 1 FROM bookings WHERE customer_id = $1 AND payment_status = 'refund_pending') AS pending_refunds,
         EXISTS (SELECT 1 FROM bookings WHERE customer_id = $1 AND booking_status IN ('completed','no_show') AND payment_status IN ('unpaid','partially_paid')) AS outstanding_balance`, [customerId]))[0];
    return [r.active_bookings && 'active bookings', r.awaiting_payment && 'bookings awaiting payment', r.pending_changes && 'booking changes in progress', r.pending_refunds && 'refunds in progress', r.outstanding_balance && 'an outstanding balance'].filter(Boolean) as string[];
  }

  async deactivate(p: AuthPrincipal, reason: string | undefined, ctx: ClientContext): Promise<DeactivationResultDto> {
    return this.ds.transaction(async (m) => {
      const u = (await m.query(`SELECT id, status FROM users WHERE id = $1 AND account_type = 'customer' AND deleted_at IS NULL FOR UPDATE`, [p.userId]))[0];
      if (!u) throw new ForbiddenException({ message: 'A customer profile is required for this operation', code: 'CUSTOMER_PROFILE_REQUIRED' });
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      if (u.status === 'disabled') return { status: 'deactivated', alreadyDeactivated: true, message: 'This account is already deactivated.' } as DeactivationResultDto;
      if (u.status !== 'active') throw new ConflictException({ message: 'Only an active account can be deactivated', code: 'ACCOUNT_NOT_ACTIVE' });
      const blockers = await this.blockers(m, customerId);
      if (blockers.length) {
        throw new ConflictException({ message: `The account cannot be deactivated while it has ${blockers.join(', ')}. Resolve or complete them first; nothing was cancelled.`, code: 'ACCOUNT_DEACTIVATION_BLOCKED' });
      }
      await this.apply(m, { userId: p.userId, customerId, from: 'active', to: 'disabled', reason: reason ?? null, changedBy: p.userId });
      const revoked = await this.sessions.revoke(m, p.userId, 'logout_all');
      await this.audit.record(m, { action: 'customer.account.deactivated', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, after: { sessionsRevoked: revoked.length }, reason, ctx });
      await this.audit.publish(m, 'customer.account.deactivated', customerId, { userId: p.userId, status: 'disabled' });
      return { status: 'deactivated', alreadyDeactivated: false, message: 'Your account has been deactivated and all sessions were signed out. Contact support to reactivate it.' };
    });
  }

  /** users.status + profile_status + history row, in the caller's transaction. */
  private async apply(m: EntityManager, a: { userId: string; customerId: string; from: string; to: CustomerStatusAction; reason: string | null; changedBy: string }): Promise<void> {
    await m.query(`UPDATE users SET status = $2 WHERE id = $1`, [a.userId, a.to]);
    await m.query(`UPDATE customer_profiles SET profile_status = $2 WHERE id = $1`, [a.customerId, STATUS_TO_PROFILE_STATUS[a.to]]);
    await m.query(`INSERT INTO customer_status_history (customer_id, from_status, to_status, reason, changed_by) VALUES ($1,$2,$3,$4,$5)`, [a.customerId, a.from, a.to, a.reason, a.changedBy]);
  }

  // ───────── deletion request ─────────
  private toDeletion(r: any): DeletionRequestDto {
    return { id: r.id, status: r.status, requestedAt: new Date(r.requested_at).toISOString(), note: DELETION_NOTE };
  }

  async requestDeletion(p: AuthPrincipal, reason: string | undefined, ctx: ClientContext): Promise<{ request: DeletionRequestDto; created: boolean }> {
    return this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const open = (await m.query(`SELECT id, status, requested_at FROM account_deletion_requests WHERE user_id = $1 AND status IN ('requested','scheduled')`, [p.userId]))[0];
      if (open) return { request: this.toDeletion(open), created: false }; // idempotent: one open request per user (unique index)
      const row = (await m.query(`INSERT INTO account_deletion_requests (user_id, reason) VALUES ($1,$2) RETURNING id, status, requested_at`, [p.userId, reason ?? null]))[0];
      await m.query(`UPDATE customer_profiles SET deletion_requested_at = now() WHERE id = $1`, [customerId]);
      await this.audit.record(m, { action: 'customer.deletion.requested', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'account_deletion_request', entityId: row.id, reason, ctx });
      await this.audit.publish(m, 'customer.deletion.requested', customerId, { requestId: row.id });
      return { request: this.toDeletion(row), created: true };
    });
  }

  async getDeletion(p: AuthPrincipal): Promise<DeletionRequestDto | null> {
    await this.ctxSvc.customerId(p);
    const r = (await this.ds.query(`SELECT id, status, requested_at FROM account_deletion_requests WHERE user_id = $1 ORDER BY requested_at DESC LIMIT 1`, [p.userId]))[0];
    return r ? this.toDeletion(r) : null;
  }

  async cancelDeletion(p: AuthPrincipal, ctx: ClientContext): Promise<DeletionRequestDto> {
    return this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const row = returnedRows<{ id: string; status: string; requested_at: Date }>(
        await m.query(`UPDATE account_deletion_requests SET status = 'cancelled' WHERE user_id = $1 AND status = 'requested' RETURNING id, status, requested_at`, [p.userId]))[0];
      if (!row) throw new NotFoundException({ message: 'There is no open deletion request that can be cancelled', code: 'DELETION_REQUEST_NOT_FOUND' });
      await m.query(`UPDATE customer_profiles SET deletion_requested_at = NULL WHERE id = $1`, [customerId]);
      await this.audit.record(m, { action: 'customer.deletion.cancelled', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'account_deletion_request', entityId: row.id, ctx });
      await this.audit.publish(m, 'customer.deletion.cancelled', customerId, { requestId: row.id });
      return this.toDeletion(row);
    });
  }

  // ───────── administrative status change ─────────
  /** Staff-driven transitions with a mandatory reason. Verification state of email/mobile is never touched here. */
  async adminSetStatus(actor: AuthPrincipal, customerId: string, to: CustomerStatusAction, reason: string, ctx: ClientContext): Promise<AdminStatusResultDto> {
    return this.ds.transaction(async (m) => {
      const link = (await m.query(`SELECT cp.user_id FROM customer_profiles cp WHERE cp.id = $1 AND cp.deleted_at IS NULL`, [customerId]))[0];
      if (!link) throw new NotFoundException('Customer not found');
      const u = (await m.query(`SELECT id, status FROM users WHERE id = $1 AND account_type = 'customer' AND deleted_at IS NULL FOR UPDATE`, [link.user_id]))[0];
      if (!u) throw new NotFoundException('Customer not found');
      await m.query(`SELECT id FROM customer_profiles WHERE id = $1 FOR UPDATE`, [customerId]);
      if (u.status === to) return { customerId, previousStatus: u.status, status: to, changed: false, sessionsRevoked: 0 };
      if (!(ADMIN_TRANSITIONS[u.status] ?? []).includes(to)) {
        throw new ConflictException({ message: `A ${u.status} account cannot be changed to ${to}`, code: 'INVALID_STATUS_TRANSITION' });
      }
      const roles: { code: string }[] = await m.query(`SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.revoked_at IS NULL`, [actor.userId]).catch(() => []);
      await this.apply(m, { userId: u.id, customerId, from: u.status, to, reason, changedBy: actor.userId });
      const revoked = to === 'active' ? [] : await this.sessions.revoke(m, u.id, 'admin_revoked');
      await this.audit.record(m, { action: 'customer.status.changed', actorUserId: actor.userId, actorRoles: roles.map((r) => r.code), customerId, before: { status: u.status }, after: { status: to, sessionsRevoked: revoked.length }, reason, ctx });
      await this.audit.publish(m, 'customer.status.changed', customerId, { userId: u.id, from: u.status, to });
      return { customerId, previousStatus: u.status, status: to, changed: true, sessionsRevoked: revoked.length };
    });
  }
}

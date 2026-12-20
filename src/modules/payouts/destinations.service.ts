import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { SensitiveDataService } from '../../infrastructure/sensitive/sensitive-data.service';
import { auditFinance, blocked, conflict, forbidden, notFound, returnedRows } from '../finance/finance-support';

export type Owner = { kind: 'driver'; id: string } | { kind: 'fleet_partner'; id: string };
const ownerCol = (o: Owner) => (o.kind === 'driver' ? 'driver_id' : 'fleet_partner_id');
const PUBLIC = `a.id, a.account_type AS "type", a.account_holder_name AS "holderName", a.bank_name AS "bankName", a.ifsc, a.account_last4 AS last4, a.status, a.is_default AS "isDefault", a.verified_at AS "verifiedAt", a.created_at AS "createdAt"`;

/** Masks for responses: the tail only, never the identifier. The ciphertext columns are never selected into a response. */
const present = (r: any) => ({ ...r, maskedIdentifier: r.last4 ? `${r.type === 'upi' ? '****@' : '********'}${r.last4}` : '********', last4: undefined });

/**
 * Payout destinations (bank account or UPI). The identifier is encrypted (AES-GCM with a per-record context), a keyed blind index enforces "one live destination per
 * beneficiary and identifier", and only a masked tail is ever returned. A destination cannot be edited (a database trigger refuses it): register a new one and
 * disable the old one, which also cancels any payout that had not been submitted. Verification is a staff attestation (no provider verification exists, D-FIN-23).
 */
@Injectable()
export class DestinationsService {
  constructor(private readonly ds: DataSource, private readonly sensitive: SensitiveDataService) {}

  async list(o: Owner) { return (await this.ds.query(`SELECT ${PUBLIC} FROM payout_accounts a WHERE a.${ownerCol(o)} = $1 AND a.deleted_at IS NULL ORDER BY a.created_at DESC LIMIT 50`, [o.id])).map(present); }

  async create(actor: string, o: Owner, d: { type: 'bank' | 'upi'; holderName: string; bankName?: string | null; ifsc?: string | null; accountNumber?: string; upiId?: string }, requestId: string | null) {
    if (d.type === 'bank' && (!d.accountNumber || !d.ifsc)) throw blocked('DESTINATION_INVALID', 'a bank destination needs accountNumber and ifsc');
    if (d.type === 'upi' && !d.upiId) throw blocked('DESTINATION_INVALID', 'a UPI destination needs upiId');
    const id = randomUUID();
    const field = d.type === 'bank' ? 'payout_account.account_number' as const : 'payout_account.upi_id' as const;
    const p = this.sensitive.protect(field, id, (d.type === 'bank' ? d.accountNumber : d.upiId)!);
    const version = this.sensitive.keyVersionOf(p.encrypted);
    return this.ds.transaction(async (m) => {
      const isDefault = !(await m.query(`SELECT 1 FROM payout_accounts WHERE ${ownerCol(o)} = $1 AND is_default AND deleted_at IS NULL`, [o.id])).length;
      try {
        await m.query(
          `INSERT INTO payout_accounts (id, ${ownerCol(o)}, account_type, account_holder_name, bank_name, ifsc, account_number_encrypted, upi_id_encrypted, account_last4, encryption_key_version, identifier_hash, is_default, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending_verification')`,
          [id, o.id, d.type, d.holderName, d.bankName ?? null, d.type === 'bank' ? d.ifsc!.toUpperCase() : null, d.type === 'bank' ? p.encrypted : null, d.type === 'upi' ? p.encrypted : null, p.last4 ?? '0000', version, p.blindIndex, isDefault]);
      } catch (e: any) { if (/uq_payout_accounts_live_identifier/.test(String(e?.message))) throw conflict('DESTINATION_EXISTS', 'this destination is already registered'); throw e; }
      await auditFinance(m, { actorUserId: actor, action: 'payout_account.created', entityType: 'payout_account', entityId: id, after: { type: d.type, status: 'pending_verification' }, requestId }); // no identifier, not even the tail
      return { id, status: 'pending_verification' };
    });
  }

  async disable(actor: string, o: Owner, id: string, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const r = returnedRows<{ id: string }>(await m.query(`UPDATE payout_accounts SET status = 'disabled', is_default = false WHERE id = $1 AND ${ownerCol(o)} = $2 AND status <> 'disabled' AND deleted_at IS NULL RETURNING id`, [id, o.id]));
      if (!r.length) throw notFound('payout destination');
      await auditFinance(m, { actorUserId: actor, action: 'payout_account.disabled', entityType: 'payout_account', entityId: id, after: { status: 'disabled' }, requestId });
      return { id, status: 'disabled' };
    });
  }

  /** Staff attestation. The verifier can never be the account's own user. */
  async verify(actor: string, id: string, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const a = (await m.query(`SELECT a.id, a.status, COALESCE((SELECT user_id FROM driver_profiles WHERE id = a.driver_id), NULL) AS driver_user FROM payout_accounts a WHERE a.id = $1 FOR UPDATE`, [id]))[0];
      if (!a) throw notFound('payout destination');
      if (a.driver_user === actor) throw forbidden('SELF_VERIFICATION', 'a destination cannot be verified by its own owner');
      if (a.status !== 'pending_verification') throw conflict('DESTINATION_NOT_PENDING', `the destination is ${a.status}`);
      await m.query(`UPDATE payout_accounts SET status = 'verified', verified_at = now(), verified_by = $2 WHERE id = $1`, [id, actor]);
      await auditFinance(m, { actorUserId: actor, action: 'payout_account.verified', entityType: 'payout_account', entityId: id, before: { status: 'pending_verification' }, after: { status: 'verified' }, requestId });
      return { id, status: 'verified' };
    });
  }

  /** The plaintext identifier, for the payout processor only (never an API). */
  async revealForPayout(accountId: string): Promise<{ type: 'bank' | 'upi'; holderName: string; bankName: string | null; ifsc: string | null; identifier: string }> {
    const a = (await this.ds.query(`SELECT id, account_type, account_holder_name, bank_name, ifsc, account_number_encrypted, upi_id_encrypted FROM payout_accounts WHERE id = $1`, [accountId]))[0];
    if (!a) throw notFound('payout destination');
    const bank = a.account_type === 'bank';
    return { type: a.account_type, holderName: a.account_holder_name, bankName: a.bank_name, ifsc: a.ifsc, identifier: this.sensitive.reveal(bank ? 'payout_account.account_number' : 'payout_account.upi_id', a.id, bank ? a.account_number_encrypted : a.upi_id_encrypted) };
  }
}

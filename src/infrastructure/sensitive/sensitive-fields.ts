import { UnprocessableEntityException } from '@nestjs/common';

/**
 * Registry of every sensitive identifier protected by SensitiveDataService. Adding a field means adding it HERE (and a column pair
 * in the schema spec): the field id and `entity`/`column` are part of the authenticated associated data, so they must never change
 * for a field that already holds data.
 *
 * Classification (see docs/fleet/sensitive-data-encryption.md for the full inventory):
 *  - encrypted + masked:                 PAN, document numbers, driving licence number
 *  - encrypted + keyed blind index:      driving licence number only (existing live-uniqueness rule on licence_number_hash)
 *  - intentionally NOT encrypted:        GSTIN (public business id), vehicle registration number (operational lookup, unique,
 *                                        dispatch-visible), UUIDs, SHA-256 file hashes, document type codes
 */
export type SensitiveFieldId =
  | 'fleet_partner.pan'
  | 'fleet_partner_document.document_number'
  | 'vehicle_document.document_number'
  | 'driver_document.document_number'
  | 'driver_profile.licence_number'
  | 'device_token.token'
  | 'payout_account.account_number'
  | 'payout_account.upi_id';

export interface SensitiveFieldDef {
  id: SensitiveFieldId;
  /** AAD entity name (stable). */
  entity: string;
  /** AAD field name (stable). */
  column: string;
  label: string;
  table: string;
  encryptedColumn: string;
  last4Column: string;
  /** Legacy plaintext column still present in the schema (blocked for new writes), if any. */
  plaintextColumn?: string;
  /** Keyed HMAC blind index column (only where equality lookup / uniqueness is a real requirement). */
  blindIndexColumn?: string;
  /** Characters shown before the tail in masked output. */
  maskPrefix: string;
  /** Minimum normalized length before a 4-character tail may be revealed. */
  minLengthForTail: number;
  normalize(raw: string): string;
}

const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]');

function base(raw: unknown, label: string): string {
  if (typeof raw !== 'string') throw invalid(label);
  if (CONTROL.test(raw)) throw invalid(label);
  return raw.normalize('NFKC');
}
const invalid = (label: string) => new UnprocessableEntityException({ message: `${label} is not valid`, code: 'INVALID_IDENTIFIER' });

export const SENSITIVE_FIELDS: Record<SensitiveFieldId, SensitiveFieldDef> = {
  'fleet_partner.pan': {
    id: 'fleet_partner.pan', entity: 'fleet_partner', column: 'pan', label: 'PAN', table: 'fleet_partners',
    encryptedColumn: 'pan_encrypted', last4Column: 'pan_last4', plaintextColumn: 'pan', maskPrefix: '******', minLengthForTail: 10,
    // the same shape the existing ck_fleet_partners_pan_format enforces
    normalize(raw) { const v = base(raw, 'PAN').trim().toUpperCase(); if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v)) throw invalid('PAN'); return v; },
  },
  'fleet_partner_document.document_number': docNumber('fleet_partner_document', 'fleet_partner_documents'),
  'vehicle_document.document_number': docNumber('vehicle_document', 'vehicle_documents'),
  'driver_document.document_number': docNumber('driver_document', 'driver_documents'),
  'driver_profile.licence_number': {
    id: 'driver_profile.licence_number', entity: 'driver_profile', column: 'licence_number', label: 'Driving licence number', table: 'driver_profiles',
    encryptedColumn: 'licence_number_encrypted', last4Column: 'licence_number_last4', blindIndexColumn: 'licence_number_hash',
    maskPrefix: '********', minLengthForTail: 8,
    // Engineering default pending business approval: separators are not significant; 8-40 letters/digits. Not an official format rule.
    normalize(raw) { const v = base(raw, 'Licence number').toUpperCase().replace(/[\s\-/.]/g, ''); if (!/^[A-Z0-9]{8,40}$/.test(v)) throw invalid('Licence number'); return v; },
  },
  // Push device token (Phase 17). Encrypted at rest; the blind index is the ONLY lookup/uniqueness path; the tail is never returned by any API.
  'device_token.token': {
    id: 'device_token.token', entity: 'device_token', column: 'token', label: 'Push token', table: 'device_tokens',
    encryptedColumn: 'token_encrypted', last4Column: 'token_last4', blindIndexColumn: 'token_hash', maskPrefix: '********', minLengthForTail: 20,
    // Provider tokens are opaque; only hygiene is enforced (no whitespace/control characters, 20-4096 chars).
    normalize(raw) { const v = base(raw, 'Push token').trim(); if (v.length < 20 || v.length > 4096 || /\s/.test(v)) throw invalid('Push token'); return v; },
  },
  // Payout destinations (Phase 18). Encrypted at rest, masked everywhere, never logged or written to an outbox payload. The blind index (identifier_hash) enforces
  // "one live destination per beneficiary and identifier"; the same column serves both kinds because a destination holds exactly one identifier.
  'payout_account.account_number': {
    id: 'payout_account.account_number', entity: 'payout_account', column: 'account_number', label: 'Account number', table: 'payout_accounts',
    encryptedColumn: 'account_number_encrypted', last4Column: 'account_last4', blindIndexColumn: 'identifier_hash', maskPrefix: '********', minLengthForTail: 4,
    // Engineering hygiene only (digits, 6-24): bank formats differ and no official rule has been supplied.
    normalize(raw) { const v = base(raw, 'Account number').replace(/[\s-]/g, ''); if (!/^[0-9]{6,24}$/.test(v)) throw invalid('Account number'); return v; },
  },
  'payout_account.upi_id': {
    id: 'payout_account.upi_id', entity: 'payout_account', column: 'upi_id', label: 'UPI ID', table: 'payout_accounts',
    encryptedColumn: 'upi_id_encrypted', last4Column: 'account_last4', blindIndexColumn: 'identifier_hash', maskPrefix: '********', minLengthForTail: 4,
    normalize(raw) { const v = base(raw, 'UPI ID').trim().toLowerCase(); if (!/^[a-z0-9._-]{2,64}@[a-z][a-z0-9]{1,31}$/.test(v)) throw invalid('UPI ID'); return v; },
  },
};

function docNumber(entity: string, table: string): SensitiveFieldDef {
  return {
    id: `${entity}.document_number` as SensitiveFieldId, entity, column: 'document_number', label: 'Document number', table,
    encryptedColumn: 'document_number_encrypted', last4Column: 'document_number_last4', plaintextColumn: 'document_number',
    maskPrefix: '********', minLengthForTail: 8,
    // Engineering default: document numbers have no single official format, so only hygiene is enforced (NFKC, trimmed, single spaces, upper case, 1-100 chars).
    normalize(raw) { const v = base(raw, 'Document number').trim().replace(/\s+/g, ' ').toUpperCase(); if (v.length < 1 || v.length > 100) throw invalid('Document number'); return v; },
  };
}

/** Pure: usable anywhere (no keys needed). A short value reveals nothing; a missing value yields null. */
export function maskIdentifier(def: SensitiveFieldDef, v: { last4: string | null; present: boolean }): string | null {
  if (!v.present) return null;
  return v.last4 ? `${def.maskPrefix}${v.last4}` : '********';
}

/** The tail stored next to the ciphertext so list endpoints can mask without decrypting. Null when the value is too short to reveal any of it. */
export function tailOf(def: SensitiveFieldDef, normalized: string): string | null {
  return normalized.length >= def.minLengthForTail ? normalized.slice(-4) : null;
}

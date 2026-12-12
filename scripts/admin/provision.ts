import type { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthAuditService } from '../../src/modules/auth/audit/auth-audit.service';
import { normalizeEmail } from '../../src/modules/auth/identifiers/identifier.util';
import { PasswordService } from '../../src/modules/auth/password/password.service';
import { EmailVerificationService } from '../../src/modules/auth/services/email-verification.service';

export const STAFF_ROLES = ['SUPER_ADMIN', 'ADMIN', 'OPERATIONS', 'DISPATCHER', 'FINANCE', 'SUPPORT'];

export interface ProvisionInput { email: string; name: string; role: string; attested: boolean }

/** Creates one staff account atomically. Throws (and changes nothing) on any failure. */
export async function provisionAdmin(app: INestApplicationContext, input: ProvisionInput, password: string): Promise<{ id: string; source: string }> {
  if (!STAFF_ROLES.includes(input.role)) throw new Error(`Role must be one of ${STAFF_ROLES.join(', ')}`);
  const email = normalizeEmail(input.email);
  if (!email) throw new Error('Email address is not valid');
  const ds = app.get(DataSource);
  const hash = await app.get(PasswordService).hashValidated(password, { email, displayName: input.name });
  return ds.transaction(async (m) => {
    const exists = (await m.query(`SELECT 1 FROM users WHERE email = $1 AND deleted_at IS NULL`, [email]))[0];
    if (exists) throw new Error('An account with this email already exists. Nothing was changed.');
    const anyStaff = (await m.query(`SELECT 1 FROM users WHERE account_type = 'staff' AND deleted_at IS NULL LIMIT 1`))[0];
    const source = anyStaff ? 'admin_provisioned' : 'system_bootstrap';
    const u = (await m.query(
      `INSERT INTO users (account_type, status, display_name, email, email_verified_at, provisioning_source) VALUES ('staff','active',$1,$2,$3,$4) RETURNING id`,
      [input.name.slice(0, 150), email, input.attested ? new Date() : null, source],
    ))[0];
    await m.query(`INSERT INTO user_credentials (user_id, password_hash, password_algorithm, must_change_password) VALUES ($1,$2,'argon2id', false)`, [u.id, hash]);
    await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status, verified_at) VALUES ($1,'email_password',$2,'active',$3)`, [u.id, email, input.attested ? new Date() : null]);
    await m.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2`, [u.id, input.role]);
    await app.get(AuthAuditService).record({ type: 'account_provisioned', userId: u.id, identifier: email, ctx: { ip: null, userAgent: 'cli:create-admin', requestId: 'cli' }, metadata: { role: input.role, source, emailVerification: input.attested ? 'operator_attested' : 'pending_email' } }, m);
    if (!input.attested) await app.get(EmailVerificationService).issue(m, u.id, email);
    return { id: u.id as string, source };
  });
}

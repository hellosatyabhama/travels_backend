import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import { AuthConfig } from '../auth.config';
import { AuthAuditService } from '../audit/auth-audit.service';
import { normalizeEmail, normalizeMobile } from '../identifiers/identifier.util';
import { PasswordService } from '../password/password.service';
import { sanitizeText } from '../crypto/token.util';
import { AccountService } from './account.service';
import { AuthRateLimiter } from './auth-rate-limiter.service';
import { EmailVerificationService } from './email-verification.service';
import { SessionService } from './session.service';
import type { ClientContext, DeviceInfo, TokenPair } from '../auth.types';
import type { UserSummary } from './account.service';

export type PublicAccountType = 'customer' | 'driver';

export interface RegisterInput {
  accountType: PublicAccountType;
  displayName: string;
  email?: string;
  mobile?: string;
  password: string;
  device?: Partial<DeviceInfo>;
  consents?: { legalDocumentId: string }[];
  marketingOptIn?: boolean;
}

export interface Registered {
  status: 'authenticated';
  tokens: TokenPair;
  user: UserSummary;
}

const CONFLICT_MESSAGE = 'The registration could not be completed with the supplied details.';

export function isUniqueViolation(e: unknown): boolean {
  return e instanceof QueryFailedError && (e.driverError as { code?: string } | undefined)?.code === '23505';
}

/**
 * Public registration for CUSTOMER and DRIVER accounts only.
 *
 * The role is derived from the endpoint, never from the request. Registration never accepts roles,
 * permissions, statuses or approval states. Everything (user, identities, credential, profile, role,
 * consent, verification token + outbox + notification, audit, first session) commits atomically.
 * Duplicate email/mobile is reported with one generic 409 (no field named) to limit enumeration.
 */
@Injectable()
export class RegistrationService {
  constructor(
    private readonly ds: DataSource,
    private readonly cfg: AuthConfig,
    private readonly passwords: PasswordService,
    private readonly accounts: AccountService,
    private readonly sessions: SessionService,
    private readonly verification: EmailVerificationService,
    private readonly audit: AuthAuditService,
    private readonly limiter: AuthRateLimiter,
  ) {}

  async register(input: RegisterInput, ctx: ClientContext): Promise<Registered> {
    const email = input.email ? normalizeEmail(input.email) : null;
    const mobile = input.mobile ? normalizeMobile(input.mobile, this.cfg.defaultCallingCode) : null;
    if (input.email && !email) throw new BadRequestException('Email address is not valid');
    if (input.mobile && !mobile) throw new BadRequestException('Mobile number is not valid');
    if (!email && !mobile) throw new BadRequestException('An email address or a mobile number is required');
    if ((email && !this.cfg.emailPasswordEnabled) || (mobile && !this.cfg.mobilePasswordEnabled && !email)) throw new BadRequestException('This sign-up method is not available');
    const displayName = sanitizeText(input.displayName, 150);
    if (!displayName) throw new BadRequestException('Name is required');

    await this.limiter.enforce('register.ip', ctx.ip);
    await this.limiter.enforce('register.identifier', email ?? mobile);

    // Hash first: identical cost whether or not the identifiers are already taken.
    const passwordHash = await this.passwords.hashValidated(input.password, { email, mobile, displayName });

    try {
      return await this.ds.transaction(async (m) => {
        const userId = await this.createAccount(m, {
          accountType: input.accountType, displayName, email, mobile, source: 'self_registration', passwordHash,
          marketingOptIn: input.marketingOptIn, consents: input.consents, ctx,
        });
        await this.audit.record({ type: 'registration_completed', userId, method: email ? 'email_password' : 'mobile_password', identifier: email ?? mobile, ctx, metadata: { accountType: input.accountType, withEmail: !!email, withMobile: !!mobile } }, m);
        if (email && this.cfg.emailVerificationEnabled) await this.verification.issue(m, userId, email, ctx);
        const method = email ? 'email_password' : 'mobile_password';
        const created = await this.sessions.createSession(m, { userId, method, device: input.device, ctx, amr: ['pwd'] });
        await this.audit.record({ type: 'login_succeeded', userId, sessionId: created.sessionId, method, ctx, metadata: { viaRegistration: true } }, m);
        const account = (await this.accounts.findById(userId, m))!;
        return { status: 'authenticated' as const, tokens: await this.sessions.buildPair(userId, created), user: await this.accounts.summary(account, m) };
      });
    } catch (e) {
      if (isUniqueViolation(e)) {
        await this.audit.record({ type: 'login_failed', identifier: email ?? mobile, ctx, failureReason: 'registration_conflict' });
        throw new ConflictException(CONFLICT_MESSAGE);
      }
      throw e;
    }
  }

  /**
   * Shared account creation used by password registration and Google sign-up. Must run in a transaction.
   * Exactly one of `passwordHash` / `googleSubject` establishes a login method.
   */
  async createAccount(
    m: EntityManager,
    p: {
      accountType: PublicAccountType;
      displayName: string;
      email: string | null;
      mobile: string | null;
      source: 'self_registration' | 'google';
      passwordHash?: string;
      googleSubject?: string;
      emailVerified?: boolean;
      marketingOptIn?: boolean;
      consents?: { legalDocumentId: string }[];
      ctx: ClientContext;
    },
  ): Promise<string> {
    await this.assertConsents(m, p.consents ?? []);
    const u = (await m.query(
      `INSERT INTO users (account_type, status, display_name, email, email_verified_at, mobile_e164, provisioning_source)
       VALUES ($1,'active',$2,$3,$4,$5,$6) RETURNING id`,
      [p.accountType, p.displayName, p.email, p.emailVerified && p.email ? new Date() : null, p.mobile, p.source],
    ))[0];
    const userId: string = u.id;
    if (p.passwordHash) {
      await m.query(`INSERT INTO user_credentials (user_id, password_hash, password_algorithm) VALUES ($1,$2,'argon2id')`, [userId, p.passwordHash]);
      if (p.email) await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status) VALUES ($1,'email_password',$2,'active')`, [userId, p.email]);
      if (p.mobile) await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status) VALUES ($1,'mobile_password',$2,'active')`, [userId, p.mobile]);
    }
    if (p.googleSubject) {
      await m.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status, verified_at) VALUES ($1,'google',$2,'active', now())`, [userId, p.googleSubject]);
    }
    if (p.accountType === 'customer') {
      await m.query(`INSERT INTO customer_profiles (user_id, marketing_opt_in) VALUES ($1,$2)`, [userId, !!p.marketingOptIn]);
    } else {
      // Licence details are collected during onboarding (later phase); approval starts at pending_documents.
      const d = (await m.query(`INSERT INTO driver_profiles (user_id) VALUES ($1) RETURNING id`, [userId]))[0];
      await m.query(`INSERT INTO driver_status_history (driver_id, status_type, from_status, to_status, reason) VALUES ($1,'approval',NULL,'pending_documents','self registration')`, [d.id]);
    }
    await this.accounts.grantRole(m, userId, p.accountType === 'customer' ? 'CUSTOMER' : 'DRIVER', null);
    for (const c of p.consents ?? []) {
      await m.query(
        `INSERT INTO consent_records (user_id, legal_document_id, action, source, ip_address, user_agent) VALUES ($1,$2,'granted','app',$3,$4)`,
        [userId, c.legalDocumentId, p.ctx.ip && /^[0-9a-fA-F:.]+$/.test(p.ctx.ip) ? p.ctx.ip : null, p.ctx.userAgent ? sanitizeText(p.ctx.userAgent, 300) : null],
      );
    }
    return userId;
  }

  /** Consent references must name real, published, currently effective documents; configured types are mandatory. */
  private async assertConsents(m: EntityManager, consents: { legalDocumentId: string }[]): Promise<void> {
    const ids = [...new Set(consents.map((c) => c.legalDocumentId))];
    const docs: { id: string; doc_type: string }[] = ids.length
      ? await m.query(`SELECT id, doc_type FROM legal_documents WHERE id = ANY($1::uuid[]) AND status = 'published' AND effective_from <= now() AND (effective_until IS NULL OR effective_until > now())`, [ids])
      : [];
    if (docs.length !== ids.length) throw new BadRequestException('A referenced legal document does not exist or is not in force');
    const types = new Set(docs.map((d) => d.doc_type));
    const missing = this.cfg.requiredConsentDocTypes.filter((t) => !types.has(t));
    if (missing.length) throw new BadRequestException(`Required consent missing: ${missing.join(', ')}`);
  }
}

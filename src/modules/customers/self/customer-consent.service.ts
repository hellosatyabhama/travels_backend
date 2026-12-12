import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { MANDATORY_DOC_TYPES, OPTIONAL_CONSENT_DOC_TYPES } from '../customer.constants';
import { CustomerAuditService } from '../customer-audit.service';
import { CustomerContextService } from '../customer-context.service';
import type { ConsentDto, ConsentListDto, LegalDocumentDto, LegalDocumentListDto, LegalDocumentSummaryDto } from '../dto/customer.dto';

export type ConsentKind = 'optional' | 'mandatory';
const CUSTOMER_DOC_TYPES = [...MANDATORY_DOC_TYPES, ...OPTIONAL_CONSENT_DOC_TYPES] as string[];
const IP_RE = /^[0-9a-fA-F:.]+$/;

/** A document is "current" when published and inside its effective window. Nothing else can be accepted. */
const CURRENT = `d.status = 'published' AND d.effective_from <= now() AND (d.effective_until IS NULL OR d.effective_until > now())`;
const iso = (d: Date | string): string => new Date(d).toISOString();

const summary = (r: any): LegalDocumentSummaryDto => ({ id: r.id, docType: r.doc_type, version: r.version, language: r.language, title: r.title, effectiveFrom: iso(r.effective_from), contentSha256: r.content_sha256 });

/**
 * Legal documents and consent. consent_records is append-only: a grant, a withdrawal and a re-grant are three rows, and
 * the latest row per (user, document) is the current state. Nothing is inferred: no row means "not given", an absent
 * response is never consent, and no legal text is ever generated here (documents come from legal_documents only).
 */
@Injectable()
export class CustomerConsentService {
  constructor(private readonly ds: DataSource, private readonly ctxSvc: CustomerContextService, private readonly audit: CustomerAuditService) {}

  // ───────── public documents ─────────
  async listPublic(language?: string): Promise<LegalDocumentListDto> {
    const rows = await this.ds.query(
      `SELECT d.id, d.doc_type, d.version, d.language, d.title, d.effective_from, d.content_sha256 FROM legal_documents d
        WHERE ${CURRENT} AND d.doc_type = ANY($1::text[]) AND ($2::text IS NULL OR d.language = $2) ORDER BY d.doc_type, d.language`, [CUSTOMER_DOC_TYPES, language ?? null]);
    const have = new Set(rows.map((r: any) => r.doc_type));
    return { items: rows.map(summary), missingTypes: CUSTOMER_DOC_TYPES.filter((t) => !have.has(t)) };
  }

  async getPublic(docType: string, language = 'en'): Promise<LegalDocumentDto> {
    const r = (await this.ds.query(
      `SELECT d.id, d.doc_type, d.version, d.language, d.title, d.effective_from, d.content_sha256, d.content FROM legal_documents d
        WHERE ${CURRENT} AND d.doc_type = $1 AND d.language = $2 ORDER BY d.effective_from DESC LIMIT 1`, [docType, language]))[0];
    if (!r) throw new NotFoundException({ message: 'No published version of this document is available (configuration required)', code: 'LEGAL_DOCUMENT_UNAVAILABLE' });
    return { ...summary(r), content: r.content };
  }

  // ───────── customer state ─────────
  async list(p: AuthPrincipal, kind: ConsentKind): Promise<ConsentListDto> {
    await this.ctxSvc.customerId(p);
    const types = kind === 'mandatory' ? [...MANDATORY_DOC_TYPES] : [...OPTIONAL_CONSENT_DOC_TYPES];
    const items = await this.ds.query(
      `SELECT * FROM (
         SELECT DISTINCT ON (cr.legal_document_id) cr.id AS consent_id, cr.action, cr.occurred_at, d.id, d.doc_type, d.version, d.language, d.title,
                EXISTS (SELECT 1 FROM legal_documents n WHERE n.doc_type = d.doc_type AND n.language = d.language AND n.id <> d.id AND n.status = 'published' AND n.effective_from <= now() AND (n.effective_until IS NULL OR n.effective_until > now())
                          AND NOT (d.status = 'published' AND d.effective_from <= now() AND (d.effective_until IS NULL OR d.effective_until > now()))) AS superseded
           FROM consent_records cr JOIN legal_documents d ON d.id = cr.legal_document_id
          WHERE cr.user_id = $1 AND d.doc_type = ANY($2::text[])
          ORDER BY cr.legal_document_id, cr.occurred_at DESC, cr.id DESC) latest
        ORDER BY occurred_at DESC`, [p.userId, types]);
    const pending = await this.ds.query(
      `SELECT d.id, d.doc_type, d.version, d.language, d.title, d.effective_from, d.content_sha256 FROM legal_documents d
        WHERE ${CURRENT} AND d.doc_type = ANY($2::text[])
          AND COALESCE((SELECT cr.action FROM consent_records cr WHERE cr.user_id = $1 AND cr.legal_document_id = d.id ORDER BY cr.occurred_at DESC, cr.id DESC LIMIT 1), 'withdrawn') <> 'granted'
        ORDER BY d.doc_type, d.language`, [p.userId, types]);
    return {
      items: items.map((r: any): ConsentDto => ({ consentId: r.consent_id, documentId: r.id, docType: r.doc_type, version: r.version, language: r.language, title: r.title, state: r.action, mandatory: (MANDATORY_DOC_TYPES as readonly string[]).includes(r.doc_type), superseded: r.superseded, recordedAt: iso(r.occurred_at) })),
      pending: pending.map(summary),
    };
  }

  private async latest(m: EntityManager | DataSource, userId: string, documentId: string): Promise<{ id: string; action: string } | undefined> {
    return (await m.query(`SELECT id, action FROM consent_records WHERE user_id = $1 AND legal_document_id = $2 ORDER BY occurred_at DESC, id DESC LIMIT 1`, [userId, documentId]))[0];
  }

  private async view(m: EntityManager | DataSource, userId: string, documentId: string): Promise<ConsentDto> {
    const r = (await m.query(
      `SELECT cr.id AS consent_id, cr.action, cr.occurred_at, d.id, d.doc_type, d.version, d.language, d.title,
              (NOT (${CURRENT}) AND EXISTS (SELECT 1 FROM legal_documents d2 WHERE d2.doc_type = d.doc_type AND d2.language = d.language AND d2.id <> d.id AND d2.status = 'published' AND d2.effective_from <= now() AND (d2.effective_until IS NULL OR d2.effective_until > now()))) AS superseded
         FROM consent_records cr JOIN legal_documents d ON d.id = cr.legal_document_id
        WHERE cr.user_id = $1 AND cr.legal_document_id = $2 ORDER BY cr.occurred_at DESC, cr.id DESC LIMIT 1`, [userId, documentId]))[0];
    return { consentId: r.consent_id, documentId: r.id, docType: r.doc_type, version: r.version, language: r.language, title: r.title, state: r.action, mandatory: (MANDATORY_DOC_TYPES as readonly string[]).includes(r.doc_type), superseded: r.superseded, recordedAt: iso(r.occurred_at) };
  }

  /** marketing_opt_in mirrors "some marketing consent document is currently granted". Derived, never set directly to true. */
  private async syncMarketingFlag(m: EntityManager, userId: string, customerId: string): Promise<void> {
    await m.query(
      `UPDATE customer_profiles SET marketing_opt_in = EXISTS (
         SELECT 1 FROM (SELECT DISTINCT ON (cr.legal_document_id) cr.action FROM consent_records cr JOIN legal_documents d ON d.id = cr.legal_document_id
                         WHERE cr.user_id = $1 AND d.doc_type = 'marketing_consent' ORDER BY cr.legal_document_id, cr.occurred_at DESC, cr.id DESC) l WHERE l.action = 'granted')
       WHERE id = $2`, [userId, customerId]);
  }

  // ───────── grant / accept ─────────
  async grant(p: AuthPrincipal, documentId: string, kind: ConsentKind, ctx: ClientContext): Promise<{ consent: ConsentDto; created: boolean }> {
    const allowed = kind === 'mandatory' ? (MANDATORY_DOC_TYPES as readonly string[]) : (OPTIONAL_CONSENT_DOC_TYPES as readonly string[]);
    return this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const doc = (await m.query(`SELECT d.id, d.doc_type, d.language, d.version, (${CURRENT}) AS is_current FROM legal_documents d WHERE d.id = $1`, [documentId]))[0];
      if (!doc) throw new NotFoundException({ message: 'Legal document not found', code: 'LEGAL_DOCUMENT_NOT_FOUND' });
      if (!allowed.includes(doc.doc_type)) {
        throw new UnprocessableEntityException({ message: kind === 'mandatory' ? 'Use POST /me/consents for optional consents' : 'Use POST /me/legal-acceptances for terms, privacy and cancellation documents', code: 'LEGAL_DOCUMENT_TYPE_NOT_ALLOWED' });
      }
      if (!doc.is_current) {
        const successor = (await m.query(`SELECT d.id FROM legal_documents d WHERE ${CURRENT} AND d.doc_type = $1 AND d.language = $2 AND d.id <> $3 LIMIT 1`, [doc.doc_type, doc.language, doc.id]))[0];
        if (successor) throw new ConflictException({ message: 'This version has been superseded; accept the current published version', code: 'LEGAL_DOCUMENT_SUPERSEDED' });
        throw new UnprocessableEntityException({ message: 'This document is not published', code: 'LEGAL_DOCUMENT_NOT_PUBLISHED' });
      }
      const last = await this.latest(m, p.userId, documentId);
      if (last?.action === 'granted') return { consent: await this.view(m, p.userId, documentId), created: false }; // idempotent
      await m.query(
        `INSERT INTO consent_records (user_id, legal_document_id, action, source, ip_address, user_agent, occurred_at) VALUES ($1,$2,'granted',$3,$4,$5,clock_timestamp())`,
        [p.userId, documentId, p.session?.platform === 'web' ? 'web' : 'app', ctx.ip && IP_RE.test(ctx.ip) ? ctx.ip : null, ctx.userAgent ? ctx.userAgent.slice(0, 300) : null]);
      if (doc.doc_type === 'marketing_consent') await this.syncMarketingFlag(m, p.userId, customerId);
      const action = kind === 'mandatory' ? 'customer.legal_document.accepted' : 'customer.consent.granted';
      await this.audit.record(m, { action, actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'legal_document', entityId: documentId, after: { docType: doc.doc_type, version: doc.version }, ctx });
      await this.audit.publish(m, action === 'customer.consent.granted' ? 'customer.consent.granted' : 'customer.legal.accepted', customerId, { documentId, docType: doc.doc_type, documentVersion: doc.version });
      return { consent: await this.view(m, p.userId, documentId), created: true };
    });
  }

  // ───────── withdraw ─────────
  /** Appends a withdrawal; history is preserved. Mandatory acceptances cannot be withdrawn (use account deactivation/deletion). */
  async withdraw(p: AuthPrincipal, consentId: string, ctx: ClientContext): Promise<ConsentDto> {
    return this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const rec = (await m.query(
        `SELECT cr.legal_document_id, d.doc_type, d.version FROM consent_records cr JOIN legal_documents d ON d.id = cr.legal_document_id WHERE cr.id = $1 AND cr.user_id = $2`, [consentId, p.userId]))[0];
      if (!rec) throw new NotFoundException({ message: 'Consent record not found', code: 'CONSENT_NOT_FOUND' });
      if (!(OPTIONAL_CONSENT_DOC_TYPES as readonly string[]).includes(rec.doc_type)) {
        throw new UnprocessableEntityException({ message: 'Acceptance of terms, privacy and cancellation policies cannot be withdrawn; deactivate the account instead', code: 'CONSENT_NOT_WITHDRAWABLE' });
      }
      const last = await this.latest(m, p.userId, rec.legal_document_id);
      if (last?.action !== 'withdrawn') {
        await m.query(
          `INSERT INTO consent_records (user_id, legal_document_id, action, source, ip_address, user_agent, occurred_at) VALUES ($1,$2,'withdrawn',$3,$4,$5,clock_timestamp())`,
          [p.userId, rec.legal_document_id, p.session?.platform === 'web' ? 'web' : 'app', ctx.ip && IP_RE.test(ctx.ip) ? ctx.ip : null, ctx.userAgent ? ctx.userAgent.slice(0, 300) : null]);
        if (rec.doc_type === 'marketing_consent') await this.syncMarketingFlag(m, p.userId, customerId);
        await this.audit.record(m, { action: 'customer.consent.withdrawn', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'legal_document', entityId: rec.legal_document_id, after: { docType: rec.doc_type, version: rec.version }, ctx });
        await this.audit.publish(m, 'customer.consent.withdrawn', customerId, { documentId: rec.legal_document_id, docType: rec.doc_type });
      }
      return this.view(m, p.userId, rec.legal_document_id);
    });
  }
}

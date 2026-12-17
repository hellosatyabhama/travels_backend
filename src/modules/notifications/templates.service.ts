import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { purposeDef, PurposeDef } from './core/registry';
import { allowedVariables, LOCALE, render, sampleVariables, validateTemplate } from './core/renderer';
import type { Channel } from './core/types';
import { auditNotification } from './notification-audit';
import { returnedRows } from '../auth/crypto/db-rows';

const unprocessable = (code: string, message: string, extra?: object) => new UnprocessableEntityException({ message: `${code}: ${message}`, code, ...extra });
const notFound = (code: string, what: string) => new NotFoundException({ message: `${code}: ${what} not found`, code });

export interface TemplateInput { language: string; subject?: string | null; body: string; providerTemplateRef?: string | null }
const problems = (def: PurposeDef, channel: Channel, t: { subject?: string | null; body: string }) =>
  validateTemplate(def, channel, t).map((e) => ({ code: e.code, message: e.message, variable: e.detail ?? null }));

/**
 * Template lifecycle on the Phase 8 tables: definitions (notification_templates, seeded) own versions (notification_template_versions: draft -> published -> retired).
 * The database already guarantees one published version per template+language and that a published/retired row is immutable (apart from published -> retired), so a
 * message that was rendered from version N keeps its own copy of the text (notifications.title/body) and can never change when N+1 is published.
 * The variable contract of a template is the registry's purpose definition for its event_type; a template whose event_type is not produced by any registered event
 * cannot be authored (there is nothing it could ever be rendered from).
 */
@Injectable()
export class TemplatesService {
  constructor(private readonly ds: DataSource) {}

  async list(q: { page: number; limit: number; channel?: string; eventType?: string }) {
    const w: string[] = []; const p: unknown[] = [];
    if (q.channel) { p.push(q.channel); w.push(`t.channel = $${p.length}`); }
    if (q.eventType) { p.push(q.eventType); w.push(`t.event_type = $${p.length}`); }
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM notification_templates t ${where}`, p))[0].n);
    const rows = await this.ds.query(
      `SELECT t.id, t.code, t.event_type, t.channel, t.name, t.status,
              (SELECT count(*)::int FROM notification_template_versions v WHERE v.template_id = t.id AND v.status = 'published') AS published_count,
              (SELECT count(*)::int FROM notification_template_versions v WHERE v.template_id = t.id AND v.status = 'draft') AS draft_count
         FROM notification_templates t ${where} ORDER BY t.code LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, p);
    return { total, items: rows.map((r: any) => ({ id: r.id, code: r.code, eventType: r.event_type, channel: r.channel, name: r.name, status: r.status, publishedVersions: r.published_count, draftVersions: r.draft_count, authorable: !!purposeDef(r.event_type) })) };
  }

  async detail(id: string) {
    const t = (await this.ds.query(`SELECT id, code, event_type, channel, name, status FROM notification_templates WHERE id = $1`, [id]))[0];
    if (!t) throw notFound('TEMPLATE_NOT_FOUND', 'template');
    const versions = await this.ds.query(
      `SELECT id, version_number, language, subject, body, status, provider_template_ref, published_at, created_at FROM notification_template_versions WHERE template_id = $1 ORDER BY language, version_number DESC LIMIT 200`, [id]);
    const def = purposeDef(t.event_type);
    return {
      id: t.id, code: t.code, eventType: t.event_type, channel: t.channel, name: t.name, status: t.status, authorable: !!def,
      variables: def ? Object.entries(def.variables).map(([name, v]) => ({ name, required: v.required, allowedOnChannel: allowedVariables(def, t.channel).includes(name), description: v.description })) : [],
      versions: versions.map((v: any) => ({ id: v.id, versionNumber: v.version_number, language: v.language, subject: v.subject, body: v.body, status: v.status, providerTemplateRef: v.provider_template_ref, publishedAt: v.published_at ? new Date(v.published_at).toISOString() : null, createdAt: new Date(v.created_at).toISOString() })),
    };
  }

  private async tpl(id: string) {
    const t = (await this.ds.query(`SELECT id, event_type, channel, status FROM notification_templates WHERE id = $1`, [id]))[0];
    if (!t) throw notFound('TEMPLATE_NOT_FOUND', 'template');
    const def = purposeDef(t.event_type);
    if (!def) throw unprocessable('TEMPLATE_PURPOSE_NOT_ACTIVE', 'no registered business event produces this template, so it cannot be authored yet');
    if (!def.channels.includes(t.channel)) throw unprocessable('TEMPLATE_CHANNEL_NOT_SUPPORTED', `the ${def.purpose} notification is not sent on ${t.channel}`);
    return { t, def };
  }

  /** Validation + synthetic render. Reads no customer data, writes nothing, sends nothing, queues nothing. */
  async preview(templateId: string, input: TemplateInput) {
    const { t, def } = await this.tpl(templateId);
    if (!LOCALE.test(input.language)) throw unprocessable('TEMPLATE_LOCALE_INVALID', 'language must look like en or en-IN');
    const errs = problems(def, t.channel, input);
    if (errs.length) return { valid: false, errors: errs, rendered: null, sampleVariables: sampleVariables(def) };
    const r = render(def, t.channel, input, sampleVariables(def));
    return { valid: true, errors: [], rendered: { title: r.title, body: r.body, html: r.html }, sampleVariables: sampleVariables(def) };
  }

  async createDraft(actor: string, templateId: string, input: TemplateInput, requestId?: string | null) {
    const { t, def } = await this.tpl(templateId);
    if (!LOCALE.test(input.language)) throw unprocessable('TEMPLATE_LOCALE_INVALID', 'language must look like en or en-IN');
    const errs = problems(def, t.channel, input);
    if (errs.length) throw unprocessable('TEMPLATE_INVALID', errs[0].message, { errors: errs });
    return this.ds.transaction(async (m) => {
      await m.query(`SELECT 1 FROM notification_templates WHERE id = $1 FOR UPDATE`, [templateId]); // serialises version numbering
      const next = Number((await m.query(`SELECT COALESCE(max(version_number), 0) + 1 AS n FROM notification_template_versions WHERE template_id = $1 AND language = $2`, [templateId, input.language]))[0].n);
      const v = (await m.query(
        `INSERT INTO notification_template_versions (template_id, version_number, language, subject, body, status, provider_template_ref, created_by) VALUES ($1,$2,$3,$4,$5,'draft',$6,$7) RETURNING id`,
        [templateId, next, input.language, input.subject ?? null, input.body, input.providerTemplateRef ?? null, actor]))[0];
      await auditNotification(m, { actorUserId: actor, action: 'notification.template_version.created', entityType: 'notification_template_version', entityId: v.id, after: { templateId, versionNumber: next, language: input.language, status: 'draft' }, requestId });
      return this.version(m, v.id);
    });
  }

  async updateDraft(actor: string, versionId: string, input: Partial<TemplateInput>, requestId?: string | null) {
    const cur = await this.loadVersion(versionId);
    if (cur.status !== 'draft') throw new ConflictException({ message: 'TEMPLATE_VERSION_NOT_DRAFT: only a draft can be edited; create a new version instead', code: 'TEMPLATE_VERSION_NOT_DRAFT' });
    const { t, def } = await this.tpl(cur.template_id);
    const next = { subject: input.subject !== undefined ? input.subject : cur.subject, body: input.body ?? cur.body, providerTemplateRef: input.providerTemplateRef !== undefined ? input.providerTemplateRef : cur.provider_template_ref };
    const errs = problems(def, t.channel, next);
    if (errs.length) throw unprocessable('TEMPLATE_INVALID', errs[0].message, { errors: errs });
    return this.ds.transaction(async (m) => {
      const u = returnedRows(await m.query(
        `UPDATE notification_template_versions SET subject = $2, body = $3, provider_template_ref = $4 WHERE id = $1 AND status = 'draft' RETURNING id`, [versionId, next.subject ?? null, next.body, next.providerTemplateRef ?? null]));
      if (!u.length) throw new ConflictException({ message: 'TEMPLATE_VERSION_NOT_DRAFT: the version changed state', code: 'TEMPLATE_VERSION_NOT_DRAFT' });
      await auditNotification(m, { actorUserId: actor, action: 'notification.template_version.updated', entityType: 'notification_template_version', entityId: versionId, after: { status: 'draft' }, requestId });
      return this.version(m, versionId);
    });
  }

  /** Publishing re-validates, retires the version currently live for the same template+language and publishes this one atomically. Requires MFA/step-up at the controller. */
  async publish(actor: string, versionId: string, reason: string, requestId?: string | null) {
    const cur = await this.loadVersion(versionId);
    const { t, def } = await this.tpl(cur.template_id);
    if (t.status !== 'active') throw new ConflictException({ message: 'TEMPLATE_INACTIVE: the template definition is inactive', code: 'TEMPLATE_INACTIVE' });
    const errs = problems(def, t.channel, cur);
    if (errs.length) throw unprocessable('TEMPLATE_INVALID', errs[0].message, { errors: errs });
    return this.ds.transaction(async (m) => {
      await m.query(`SELECT 1 FROM notification_templates WHERE id = $1 FOR UPDATE`, [cur.template_id]);
      const v = (await m.query(`SELECT status, language FROM notification_template_versions WHERE id = $1 FOR UPDATE`, [versionId]))[0];
      if (v.status !== 'draft') throw new ConflictException({ message: `TEMPLATE_VERSION_NOT_DRAFT: version is ${v.status}`, code: 'TEMPLATE_VERSION_NOT_DRAFT' });
      const prev = (await m.query(`SELECT id FROM notification_template_versions WHERE template_id = $1 AND language = $2 AND status = 'published' FOR UPDATE`, [cur.template_id, v.language]))[0];
      if (prev) await m.query(`UPDATE notification_template_versions SET status = 'retired' WHERE id = $1`, [prev.id]);
      await m.query(`UPDATE notification_template_versions SET status = 'published', published_at = now(), published_by = $2 WHERE id = $1`, [versionId, actor]);
      await auditNotification(m, { actorUserId: actor, action: 'notification.template_version.published', entityType: 'notification_template_version', entityId: versionId, before: { status: 'draft', replacedVersionId: prev?.id ?? null }, after: { status: 'published', templateId: cur.template_id, language: v.language }, reason, requestId });
      return this.version(m, versionId);
    });
  }

  async retire(actor: string, versionId: string, reason: string, requestId?: string | null) {
    const cur = await this.loadVersion(versionId);
    if (cur.status !== 'published') throw new ConflictException({ message: `TEMPLATE_VERSION_NOT_PUBLISHED: version is ${cur.status}`, code: 'TEMPLATE_VERSION_NOT_PUBLISHED' });
    return this.ds.transaction(async (m) => {
      const u = returnedRows(await m.query(
        `UPDATE notification_template_versions SET status = 'retired' WHERE id = $1 AND status = 'published' RETURNING id`, [versionId]));
      if (!u.length) throw new ConflictException({ message: 'TEMPLATE_VERSION_NOT_PUBLISHED: the version changed state', code: 'TEMPLATE_VERSION_NOT_PUBLISHED' });
      await auditNotification(m, { actorUserId: actor, action: 'notification.template_version.retired', entityType: 'notification_template_version', entityId: versionId, before: { status: 'published' }, after: { status: 'retired' }, reason, requestId });
      return this.version(m, versionId);
    });
  }

  private async loadVersion(id: string) {
    const v = (await this.ds.query(`SELECT id, template_id, language, subject, body, status, provider_template_ref FROM notification_template_versions WHERE id = $1`, [id]))[0];
    if (!v) throw notFound('TEMPLATE_VERSION_NOT_FOUND', 'template version');
    return v as { id: string; template_id: string; language: string; subject: string | null; body: string; status: string; provider_template_ref: string | null };
  }
  private async version(m: DataSource | import('typeorm').EntityManager, id: string) {
    const v = (await m.query(`SELECT id, template_id, version_number, language, subject, body, status, provider_template_ref, published_at, created_at FROM notification_template_versions WHERE id = $1`, [id]))[0];
    return { id: v.id, templateId: v.template_id, versionNumber: v.version_number, language: v.language, subject: v.subject, body: v.body, status: v.status, providerTemplateRef: v.provider_template_ref, publishedAt: v.published_at ? new Date(v.published_at).toISOString() : null, createdAt: new Date(v.created_at).toISOString() };
  }
}

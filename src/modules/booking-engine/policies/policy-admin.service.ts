import { createHash } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { badRequest, iso, like, minorOrNull, notFound, unprocessable } from '../../commercial/common';
import { binder, pageLimit, pageOf } from '../../commercial/query';
import type { CreatePolicyDefinitionDto, CreatePolicyVersionDto, PolicyQuery, PolicyRuleInDto, PolicyType, RetirePolicyVersionDto, UpdatePolicyVersionDto } from './policy.dto';

const stable = (v: unknown): string => (v === null || typeof v !== 'object' ? JSON.stringify(v ?? null) : Array.isArray(v) ? `[${v.map(stable).join(',')}]` : `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as any)[k])}`).join(',')}}`);

/**
 * Administration of cancellation and rescheduling policies (policy_definitions -> policy_versions -> rule tiers).
 *
 * A version is a DRAFT until published; a published version is immutable in the database (only its end date and its retirement may
 * change), so quotations and bookings that reference it keep the exact terms they were sold under. No tier values are seeded: every
 * number comes from an administrator. Publishing validates that the tiers cover every possible lead time (no gap, no overlap, the last
 * tier open-ended) and that no other version of the same TYPE is in force at the same time, so a quotation can never see two policies.
 */
@Injectable()
export class PolicyAdminService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService) {}

  /* ------------------------------------------------------------ definitions */
  async list(q: PolicyQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where: string[] = [];
    if (q.policyType) where.push(`t.policy_type = ${b(q.policyType)}`);
    if (q.q) where.push(`(t.code ILIKE ${b(`%${like(q.q)}%`)} OR t.name ILIKE ${b(`%${like(q.q)}%`)})`);
    return pageOf(this.ds, {
      select: `t.id, t.code, t.policy_type, t.name, t.description, (SELECT count(*)::int FROM policy_versions v WHERE v.policy_definition_id = t.id) AS version_count`,
      from: 'policy_definitions t', where, vals, orderBy: `t.code ${q.sortOrder === 'desc' ? 'DESC' : 'ASC'}`, page: q.page ?? 1, limit: pageLimit(q.limit ?? 20),
    }, (r) => this.defView(r));
  }
  private defView(r: any, versions?: any[]) {
    return { id: r.id, code: r.code, policyType: r.policy_type, name: r.name, description: r.description ?? null, versionCount: Number(r.version_count ?? versions?.length ?? 0), ...(versions ? { versions } : {}) };
  }
  async getDefinition(id: string) {
    const d = (await this.ds.query(`SELECT * FROM policy_definitions WHERE id = $1`, [id]))[0];
    if (!d) throw notFound('policy', 'POLICY_NOT_FOUND');
    const ids: any[] = await this.ds.query(`SELECT id FROM policy_versions WHERE policy_definition_id = $1 ORDER BY version_number DESC`, [id]);
    const versions = []; for (const v of ids) versions.push(await this.versionView(this.ds, v.id));
    return this.defView(d, versions);
  }
  async createDefinition(p: AuthPrincipal, dto: CreatePolicyDefinitionDto, ctx: ClientContext) {
    try {
      return await this.ds.transaction(async (m) => {
        const r = (await m.query(`INSERT INTO policy_definitions (code, policy_type, name, description) VALUES ($1,$2,$3,$4) RETURNING id`, [dto.code, dto.policyType, dto.name, dto.description ?? null]))[0];
        await this.audit.record(m, { action: 'commercial.policy.created', actorUserId: p.userId, entityType: 'policy_definition', entityId: r.id, after: { policyType: dto.policyType }, ctx });
        return this.defView((await m.query(`SELECT * FROM policy_definitions WHERE id = $1`, [r.id]))[0], []);
      });
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException({ message: 'POLICY_CODE_TAKEN: a policy with this code already exists', code: 'POLICY_CODE_TAKEN' });
      throw e;
    }
  }

  /* ------------------------------------------------------------ versions */
  async versionView(db: DataSource | EntityManager, id: string) {
    const v = (await db.query(`SELECT v.*, d.code AS definition_code, d.policy_type FROM policy_versions v JOIN policy_definitions d ON d.id = v.policy_definition_id WHERE v.id = $1`, [id]))[0];
    if (!v) throw notFound('policy version', 'POLICY_VERSION_NOT_FOUND');
    const rules: any[] = v.policy_type === 'cancellation'
      ? await db.query(`SELECT * FROM cancellation_policy_rules WHERE policy_version_id = $1 ORDER BY min_hours_before_pickup`, [id])
      : await db.query(`SELECT * FROM rescheduling_policy_rules WHERE policy_version_id = $1 ORDER BY min_hours_before_pickup`, [id]);
    return {
      id: v.id, definitionId: v.policy_definition_id, definitionCode: v.definition_code, policyType: v.policy_type, versionNumber: v.version_number, status: v.status,
      effectiveFrom: iso(v.effective_from)!, effectiveUntil: iso(v.effective_until), acknowledgementText: v.acknowledgement_text ?? null, publishedAt: iso(v.published_at), contentHash: v.content_sha256 ? String(v.content_sha256).trim() : null,
      rules: rules.map((r) => this.ruleView(v.policy_type, r)),
    };
  }
  private ruleView(type: string, r: any) {
    const c = type === 'cancellation';
    return {
      minHoursBeforePickup: r.min_hours_before_pickup, maxHoursBeforePickup: r.max_hours_before_pickup ?? null,
      chargeType: c ? r.charge_type : null, chargeAmountMinor: c ? minorOrNull(r.charge_amount_minor) : null, chargeBps: c ? r.charge_bps ?? null : null, refundableBps: c ? r.refundable_bps : null,
      isAllowed: c ? null : r.is_allowed, feeType: c ? null : r.fee_type, feeAmountMinor: c ? null : minorOrNull(r.fee_amount_minor), feeBps: c ? null : r.fee_bps ?? null, maxReschedules: c ? null : r.max_reschedules ?? null,
    };
  }
  getVersion(id: string) { return this.versionView(this.ds, id); }

  /** Per-type field rules the DTO cannot express. Throws a precise 400 for the first problem. */
  private checkRules(type: PolicyType, rules: PolicyRuleInDto[]): void {
    for (const [i, r] of rules.entries()) {
      const at = `rule ${i + 1}`;
      if (r.maxHoursBeforePickup != null && r.maxHoursBeforePickup <= r.minHoursBeforePickup) throw badRequest('POLICY_RULE_INVALID', `${at}: the upper bound must be above the lower bound`);
      if (type === 'cancellation') {
        const t = r.chargeType ?? 'none';
        if (r.isAllowed !== undefined || r.feeType !== undefined || r.feeAmountMinor != null || r.feeBps != null || r.maxReschedules != null) throw badRequest('POLICY_RULE_INVALID', `${at}: rescheduling fields do not belong in a cancellation policy`);
        if (r.refundableBps === undefined) throw badRequest('POLICY_RULE_INVALID', `${at}: refundableBps is required`);
        if (t === 'none' && (r.chargeAmountMinor != null || r.chargeBps != null)) throw badRequest('POLICY_RULE_INVALID', `${at}: a "none" charge carries no amount`);
        if (t === 'flat' && (r.chargeAmountMinor == null || r.chargeBps != null)) throw badRequest('POLICY_RULE_INVALID', `${at}: a flat charge needs chargeAmountMinor and no chargeBps`);
        if ((t === 'percent_of_total' || t === 'percent_of_paid') && (r.chargeBps == null || r.chargeAmountMinor != null)) throw badRequest('POLICY_RULE_INVALID', `${at}: a percentage charge needs chargeBps and no chargeAmountMinor`);
      } else {
        const t = r.feeType ?? 'none';
        if (r.chargeType !== undefined || r.chargeAmountMinor != null || r.chargeBps != null || r.refundableBps !== undefined) throw badRequest('POLICY_RULE_INVALID', `${at}: cancellation fields do not belong in a rescheduling policy`);
        if (r.isAllowed === undefined) throw badRequest('POLICY_RULE_INVALID', `${at}: isAllowed is required`);
        if (t === 'none' && (r.feeAmountMinor != null || r.feeBps != null)) throw badRequest('POLICY_RULE_INVALID', `${at}: a "none" fee carries no amount`);
        if (t === 'flat' && (r.feeAmountMinor == null || r.feeBps != null)) throw badRequest('POLICY_RULE_INVALID', `${at}: a flat fee needs feeAmountMinor and no feeBps`);
        if (t === 'percent_of_total' && (r.feeBps == null || r.feeAmountMinor != null)) throw badRequest('POLICY_RULE_INVALID', `${at}: a percentage fee needs feeBps and no feeAmountMinor`);
      }
    }
  }
  private checkDates(from: string, until?: string | null) {
    if (until && new Date(until) <= new Date(from)) throw badRequest('POLICY_DATES_INVALID', 'effectiveUntil must be after effectiveFrom');
  }
  private async writeRules(m: EntityManager, type: PolicyType, versionId: string, rules: PolicyRuleInDto[]) {
    await m.query(type === 'cancellation' ? `DELETE FROM cancellation_policy_rules WHERE policy_version_id = $1` : `DELETE FROM rescheduling_policy_rules WHERE policy_version_id = $1`, [versionId]);
    for (const [i, r] of rules.entries()) {
      try {
        if (type === 'cancellation') {
          await m.query(`INSERT INTO cancellation_policy_rules (policy_version_id, min_hours_before_pickup, max_hours_before_pickup, charge_type, charge_amount_minor, charge_bps, refundable_bps, display_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [versionId, r.minHoursBeforePickup, r.maxHoursBeforePickup ?? null, r.chargeType ?? 'none', r.chargeAmountMinor ?? null, r.chargeBps ?? null, r.refundableBps, i + 1]);
        } else {
          await m.query(`INSERT INTO rescheduling_policy_rules (policy_version_id, min_hours_before_pickup, max_hours_before_pickup, is_allowed, fee_type, fee_amount_minor, fee_bps, max_reschedules) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [versionId, r.minHoursBeforePickup, r.maxHoursBeforePickup ?? null, r.isAllowed, r.feeType ?? 'none', r.feeAmountMinor ?? null, r.feeBps ?? null, r.maxReschedules ?? null]);
        }
      } catch (e: any) {
        if (e?.code === '23P01') throw unprocessable('POLICY_TIERS_OVERLAP', 'two tiers overlap: each lead time may fall in exactly one tier');
        throw e;
      }
    }
  }

  async createVersion(p: AuthPrincipal, definitionId: string, dto: CreatePolicyVersionDto, ctx: ClientContext) {
    this.checkDates(dto.effectiveFrom, dto.effectiveUntil);
    return this.ds.transaction(async (m) => {
      const d = (await m.query(`SELECT * FROM policy_definitions WHERE id = $1 FOR UPDATE`, [definitionId]))[0];
      if (!d) throw notFound('policy', 'POLICY_NOT_FOUND');
      this.checkRules(d.policy_type, dto.rules);
      const n = Number((await m.query(`SELECT COALESCE(MAX(version_number), 0) + 1 AS n FROM policy_versions WHERE policy_definition_id = $1`, [definitionId]))[0].n);
      const v = (await m.query(`INSERT INTO policy_versions (policy_definition_id, version_number, status, effective_from, effective_until, acknowledgement_text) VALUES ($1,$2,'draft',$3,$4,$5) RETURNING id`,
        [definitionId, n, dto.effectiveFrom, dto.effectiveUntil ?? null, dto.acknowledgementText ?? null]))[0];
      await this.writeRules(m, d.policy_type, v.id, dto.rules);
      await this.audit.record(m, { action: 'commercial.policy.version_created', actorUserId: p.userId, entityType: 'policy_version', entityId: v.id, after: { versionNumber: n, status: 'draft' }, ctx });
      return this.versionView(m, v.id);
    });
  }

  async updateDraft(p: AuthPrincipal, versionId: string, dto: UpdatePolicyVersionDto, ctx: ClientContext) {
    return this.ds.transaction(async (m) => {
      const v = (await m.query(`SELECT v.*, d.policy_type FROM policy_versions v JOIN policy_definitions d ON d.id = v.policy_definition_id WHERE v.id = $1 FOR UPDATE OF v`, [versionId]))[0];
      if (!v) throw notFound('policy version', 'POLICY_VERSION_NOT_FOUND');
      if (v.status !== 'draft') throw new ConflictException({ message: 'POLICY_VERSION_LOCKED: only a draft can be edited; create a new version instead', code: 'POLICY_VERSION_LOCKED' });
      const from = dto.effectiveFrom ?? iso(v.effective_from)!;
      const until = dto.effectiveUntil === undefined ? iso(v.effective_until) : dto.effectiveUntil;
      this.checkDates(from, until);
      if (dto.rules) { this.checkRules(v.policy_type, dto.rules); await this.writeRules(m, v.policy_type, versionId, dto.rules); }
      await m.query(`UPDATE policy_versions SET effective_from = $2, effective_until = $3, acknowledgement_text = $4 WHERE id = $1`,
        [versionId, from, until, dto.acknowledgementText === undefined ? v.acknowledgement_text : dto.acknowledgementText]);
      await this.audit.record(m, { action: 'commercial.policy.version_updated', actorUserId: p.userId, entityType: 'policy_version', entityId: versionId, after: { fields: Object.keys(dto) }, ctx });
      return this.versionView(m, versionId);
    });
  }

  async publish(p: AuthPrincipal, versionId: string, ctx: ClientContext) {
    return this.ds.transaction(async (m) => {
      const head = (await m.query(`SELECT d.policy_type FROM policy_versions v JOIN policy_definitions d ON d.id = v.policy_definition_id WHERE v.id = $1`, [versionId]))[0];
      if (!head) throw notFound('policy version', 'POLICY_VERSION_NOT_FOUND');
      // one publisher per policy TYPE at a time: the "no two policies in force" rule spans definitions, which no single-table constraint can express
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`policy_publish:${head.policy_type}`]);
      const v = (await m.query(`SELECT v.*, d.policy_type, d.code AS definition_code FROM policy_versions v JOIN policy_definitions d ON d.id = v.policy_definition_id WHERE v.id = $1 FOR UPDATE OF v`, [versionId]))[0];
      if (v.status !== 'draft') throw new ConflictException({ message: 'POLICY_VERSION_LOCKED: only a draft can be published', code: 'POLICY_VERSION_LOCKED' });
      const view = await this.versionView(m, versionId);
      this.checkCoverage(view.rules);
      const clash = await m.query(
        `SELECT 1 FROM policy_versions o JOIN policy_definitions od ON od.id = o.policy_definition_id
          WHERE od.policy_type = $1 AND o.status = 'published' AND o.id <> $2 AND o.validity && tstzrange($3::timestamptz, $4::timestamptz, '[)') LIMIT 1`,
        [v.policy_type, versionId, v.effective_from, v.effective_until]);
      if (clash.length) throw unprocessable('POLICY_OVERLAP', `another ${v.policy_type} policy is in force during this period: retire it or end-date it first`);
      const hash = createHash('sha256').update(stable({ code: v.definition_code, type: v.policy_type, version: v.version_number, from: iso(v.effective_from), until: iso(v.effective_until), ack: v.acknowledgement_text, rules: view.rules })).digest('hex');
      await m.query(`UPDATE policy_versions SET status = 'published', published_at = now(), published_by = $2, content_sha256 = $3 WHERE id = $1`, [versionId, p.userId, hash]);
      await this.audit.record(m, { action: 'commercial.policy.published', actorUserId: p.userId, entityType: 'policy_version', entityId: versionId, after: { policyType: v.policy_type, versionNumber: v.version_number, contentHash: hash }, ctx });
      await this.audit.publish(m, 'commercial.policy.published', 'policy_version', versionId, { policyType: v.policy_type, versionNumber: v.version_number });
      return this.versionView(m, versionId);
    });
  }

  /** Tiers must cover [0, infinity) with no gap: otherwise some cancellation moment would have no defined consequence. */
  private checkCoverage(rules: Array<{ minHoursBeforePickup: number; maxHoursBeforePickup: number | null }>): void {
    const s = [...rules].sort((a, b) => a.minHoursBeforePickup - b.minHoursBeforePickup);
    if (!s.length || s[0].minHoursBeforePickup !== 0) throw unprocessable('POLICY_TIERS_INCOMPLETE', 'the tiers must start at 0 hours before pickup');
    for (let i = 0; i < s.length - 1; i++) if (s[i].maxHoursBeforePickup !== s[i + 1].minHoursBeforePickup) throw unprocessable('POLICY_TIERS_INCOMPLETE', 'the tiers leave a gap: each tier must end where the next one begins');
    if (s[s.length - 1].maxHoursBeforePickup !== null) throw unprocessable('POLICY_TIERS_INCOMPLETE', 'the last tier must be open-ended (no upper bound)');
  }

  async retire(p: AuthPrincipal, versionId: string, dto: RetirePolicyVersionDto, ctx: ClientContext) {
    return this.ds.transaction(async (m) => {
      const v = (await m.query(`SELECT v.*, d.policy_type FROM policy_versions v JOIN policy_definitions d ON d.id = v.policy_definition_id WHERE v.id = $1 FOR UPDATE OF v`, [versionId]))[0];
      if (!v) throw notFound('policy version', 'POLICY_VERSION_NOT_FOUND');
      if (v.status !== 'published') throw new ConflictException({ message: 'POLICY_VERSION_NOT_PUBLISHED: only a published version can be retired', code: 'POLICY_VERSION_NOT_PUBLISHED' });
      const future = dto.effectiveUntil && new Date(dto.effectiveUntil) > new Date();
      if (dto.effectiveUntil && !future) throw badRequest('POLICY_DATES_INVALID', 'effectiveUntil must be in the future; omit it to retire now');
      if (future && new Date(dto.effectiveUntil!) <= new Date(v.effective_from)) throw badRequest('POLICY_DATES_INVALID', 'effectiveUntil must be after effectiveFrom');
      if (future) {
        await m.query(`UPDATE policy_versions SET effective_until = $2 WHERE id = $1`, [versionId, dto.effectiveUntil]);
      } else {
        await m.query(`UPDATE policy_versions SET status = 'retired', effective_until = GREATEST(LEAST(COALESCE(effective_until, now()), now()), effective_from + interval '1 millisecond') WHERE id = $1`, [versionId]);
      }
      await this.audit.record(m, { action: future ? 'commercial.policy.end_dated' : 'commercial.policy.retired', actorUserId: p.userId, entityType: 'policy_version', entityId: versionId, reason: dto.reason, after: { status: future ? 'published' : 'retired' }, ctx });
      return this.versionView(m, versionId);
    });
  }
}

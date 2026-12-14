import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { eventsOf, staffToken } from './support';
import { DocumentExpiryService } from '../../src/modules/documents/engine/document-expiry.service';
import { DocumentConfig } from '../../src/modules/documents/document.config';
import { approveDocViaAdmin, cleanScanDriverDoc, newDriver, reviewedDriver, submitForReview } from './driver-support';

// Expiry is measured in the business time zone (Asia/Kolkata), but the database session runs in UTC: CURRENT_DATE is a day behind between
// 18:30 and 24:00 UTC, so fixtures compute "today" the way the service does.
describe('document queues and expiry sweeper (Phase 11.16 / 11.17)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let sweeper: DocumentExpiryService;

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN'); dispatcher = await staffToken(ctx, 'DISPATCHER');
    sweeper = ctx.app.get(DocumentExpiryService);
  });
  afterAll(async () => { await ctx.close(); });

  const get = (who: { access: string }, url: string) => new Client(ctx).get(url, who.access);
  const ids = (r: { data: { items: Array<{ id: string }> } }) => r.data.items.map((i) => i.id);
  async function eligibleDriver() {
    const { d, docs } = await reviewedDriver(ctx, admin);
    const r = await new Client(ctx).call('POST', `/admin/drivers/${d.driverId}/approve`, { token: admin.access, body: {} });
    expect(r.data.eligibilityStatus).toBe('eligible');
    return { d, docs };
  }
  const stored = async (id: string) => (await ctx.ds.query(`SELECT approval_status, eligibility_status, eligibility_reason FROM driver_profiles WHERE id = $1`, [id]))[0];

  describe('queues', () => {
    it('is limited to document reviewers and validates its parameters', async () => {
      expect((await new Client(ctx).get('/admin/documents?queue=review')).status).toBe(401);
      expect((await get(dispatcher, '/admin/documents?queue=review')).status).toBe(403);
      const cust = await registerCustomer(new Client(ctx));
      expect((await new Client(ctx).get('/admin/documents?queue=review', cust.access)).status).toBe(403);
      for (const bad of ['', '?queue=all', '?queue=review&ownerKind=bike', '?queue=expiring&withinDays=0', '?queue=expiring&withinDays=999', '?queue=review&limit=1000', '?queue=review&documentType=bad%20type', '?queue=review&partnerId=nope']) {
        expect((await get(admin, `/admin/documents${bad}`)).status).toBe(400);
      }
    });

    it('moves a driver document from awaiting_scan to review once the scan is clean, then out of both when approved', async () => {
      const d = await newDriver(ctx);
      const docs = await submitForReview(ctx, d);
      const q = (queue: string, extra = '') => get(admin, `/admin/documents?queue=${queue}&ownerKind=driver&limit=100${extra}`);
      const first = await q('awaiting_scan'); if (first.status !== 200) throw new Error(JSON.stringify(first.body));
      expect(ids(first)).toContain(docs.licenceDocId);
      expect(ids(await q('review'))).not.toContain(docs.licenceDocId);
      await cleanScanDriverDoc(ctx, docs.licenceDocId);
      expect(ids(await q('review'))).toContain(docs.licenceDocId);
      expect(ids(await q('awaiting_scan'))).not.toContain(docs.licenceDocId);
      const item = (await q('review')).data.items.find((i: any) => i.id === docs.licenceDocId);
      expect(item).toMatchObject({ ownerKind: 'driver', ownerId: d.driverId, documentType: 'DRIVER_LICENCE', status: 'uploaded', scanStatus: 'clean' });
      expect(Object.keys(item).sort()).toEqual(['daysToExpiry', 'documentType', 'expiresOn', 'id', 'ownerId', 'ownerKind', 'ownerLabel', 'partnerId', 'scanStatus', 'status', 'submittedAt']);
      await approveDocViaAdmin(ctx, admin, d.driverId, docs.licenceDocId);
      expect(ids(await q('review'))).not.toContain(docs.licenceDocId);
      expect((await q('review', '&documentType=DRIVER_IDENTITY')).data.items.every((i: any) => i.documentType === 'DRIVER_IDENTITY')).toBe(true);
    });

    it('lists approved documents by expiry window and expired ones, with stable ordering and pagination, without any job having run', async () => {
      const { d, docs } = await eligibleDriver();
      await ctx.ds.query(`UPDATE driver_documents SET expires_on = (now() AT TIME ZONE 'Asia/Kolkata')::date + 10 WHERE id = $1`, [docs.licenceDocId]);
      const soon = await get(admin, '/admin/documents?queue=expiring&withinDays=15&ownerKind=driver&limit=100');
      expect(ids(soon)).toContain(docs.licenceDocId);
      expect(soon.data.items.find((i: any) => i.id === docs.licenceDocId).daysToExpiry).toBe(10);
      expect(ids(await get(admin, '/admin/documents?queue=expiring&withinDays=5&ownerKind=driver&limit=100'))).not.toContain(docs.licenceDocId);
      await ctx.ds.query(`UPDATE driver_documents SET expires_on = (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE id = $1`, [docs.licenceDocId]);
      const expired = await get(admin, '/admin/documents?queue=expired&ownerKind=driver&limit=100');
      expect(ids(expired)).toContain(docs.licenceDocId);
      expect(expired.data.items.find((i: any) => i.id === docs.licenceDocId)).toMatchObject({ status: 'approved', daysToExpiry: -1 });
      // the live evaluation already reports the gap although the cached flag and the document status have not moved yet
      expect((await stored(d.driverId)).eligibility_status).toBe('eligible');
      const detail = await get(admin, `/admin/drivers/${d.driverId}`);
      expect(detail.data.evaluation).toMatchObject({ eligible: false, blockers: ['DOCUMENTS_NONCOMPLIANT'], documentGaps: ['DRIVER_LICENCE'] });
      const p1 = await get(admin, '/admin/documents?queue=expired&limit=1&page=1'); const p2 = await get(admin, '/admin/documents?queue=expired&limit=1&page=2');
      if (p1.data.pagination.total > 1) expect(p1.data.items[0].id).not.toBe(p2.data.items[0].id);
    });
  });

  describe('expiry sweeper', () => {
    it('is disabled by default', () => { expect(ctx.app.get(DocumentConfig).expiry.enabled).toBe(false); });

    it('persists an expired document, refreshes the cached eligibility, writes the trail and event, and is idempotent', async () => {
      const { d, docs } = await eligibleDriver();
      await ctx.ds.query(`UPDATE driver_documents SET expires_on = (now() AT TIME ZONE 'Asia/Kolkata')::date - 2 WHERE id = $1`, [docs.licenceDocId]);
      const r1 = await sweeper.runOnce();
      expect(r1.expired).toBeGreaterThanOrEqual(1);
      expect((await ctx.ds.query(`SELECT status FROM driver_documents WHERE id = $1`, [docs.licenceDocId]))[0].status).toBe('expired');
      expect(await stored(d.driverId)).toMatchObject({ approval_status: 'approved', eligibility_status: 'ineligible', eligibility_reason: 'DOCUMENTS_NONCOMPLIANT' });
      expect((await ctx.ds.query(`SELECT action, performed_by FROM document_verifications WHERE driver_document_id = $1 ORDER BY occurred_at, id`, [docs.licenceDocId])).map((x: any) => x.action)).toContain('expired');
      const types = (await eventsOf(ctx, docs.licenceDocId)).map((e: any) => e.event_type);
      expect(types).toContain('fleet.document.expired');
      expect((await eventsOf(ctx, d.driverId)).map((e: any) => e.event_type)).toContain('fleet.driver.eligibility_changed');
      expect((await ctx.ds.query(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'fleet.document.expired'`, [docs.licenceDocId])).length).toBe(1);
      // second run: nothing left to do for this document
      await sweeper.runOnce();
      expect((await eventsOf(ctx, docs.licenceDocId)).filter((e: any) => e.event_type === 'fleet.document.expired')).toHaveLength(1);
      // approval is untouched: an expired document never changes the approval or any commitment
      expect((await stored(d.driverId)).approval_status).toBe('approved');
    });

    it('refreshes eligibility when only the licence date has passed', async () => {
      const { d } = await eligibleDriver();
      await ctx.ds.query(`UPDATE driver_profiles SET licence_valid_until = (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE id = $1`, [d.driverId]);
      const r = await sweeper.runOnce();
      expect(r.driversRefreshed).toBeGreaterThanOrEqual(1);
      expect(await stored(d.driverId)).toMatchObject({ eligibility_status: 'ineligible', eligibility_reason: 'LICENCE_EXPIRED' });
    });

    it('emits one reminder per document and threshold, never twice', async () => {
      const { docs } = await eligibleDriver();
      await ctx.ds.query(`UPDATE driver_documents SET expires_on = (now() AT TIME ZONE 'Asia/Kolkata')::date + 7 WHERE id = $1`, [docs.licenceDocId]); // DRIVER_LICENCE reminds 30 days before
      await sweeper.runOnce();
      const first = (await eventsOf(ctx, docs.licenceDocId)).filter((e: any) => e.event_type === 'fleet.document.expiring');
      expect(first).toHaveLength(1);
      expect(first[0].payload).toMatchObject({ ownerKind: 'driver', documentTypeCode: 'DRIVER_LICENCE', thresholdDays: 30, version: 1 });
      await sweeper.runOnce();
      expect((await eventsOf(ctx, docs.licenceDocId)).filter((e: any) => e.event_type === 'fleet.document.expiring')).toHaveLength(1);
      expect(JSON.stringify(first[0].payload)).not.toMatch(/sha256|storage|licence_number|encrypted/i);
    });

    it('leaves live commitments and assignments untouched', async () => {
      const { d, docs } = await eligibleDriver();
      await ctx.ds.query(`UPDATE driver_documents SET expires_on = (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE id = $1`, [docs.licenceDocId]);
      const before = Number((await ctx.ds.query(`SELECT count(*) AS n FROM booking_assignments WHERE driver_id = $1`, [d.driverId]))[0].n);
      await sweeper.runOnce();
      expect(Number((await ctx.ds.query(`SELECT count(*) AS n FROM booking_assignments WHERE driver_id = $1`, [d.driverId]))[0].n)).toBe(before);
    });

    it('allows only one run at a time across instances (advisory lock)', async () => {
      const qr = ctx.ds.createQueryRunner(); await qr.connect();
      try {
        await qr.query(`SELECT pg_advisory_lock(hashtext('fleet_expiry_sweep'))`);
        expect((await sweeper.runOnce()).skipped).toBe('locked');
      } finally { await qr.query(`SELECT pg_advisory_unlock(hashtext('fleet_expiry_sweep'))`); await qr.release(); }
      expect((await sweeper.runOnce()).skipped).toBeUndefined();
    });

    it('is bounded by the batch size', async () => {
      const a = await eligibleDriver(); const b = await eligibleDriver();
      await ctx.ds.query(`UPDATE driver_documents SET expires_on = (now() AT TIME ZONE 'Asia/Kolkata')::date - 3 WHERE id = ANY($1)`, [[a.docs.licenceDocId, b.docs.licenceDocId]]);
      const r = await sweeper.runOnce({ batch: 1 });
      expect(r.expired).toBeLessThanOrEqual(3); // at most `batch` per owner kind
      await sweeper.runOnce({ batch: 100 });
      expect((await ctx.ds.query(`SELECT count(*) AS n FROM driver_documents WHERE id = ANY($1) AND status = 'expired'`, [[a.docs.licenceDocId, b.docs.licenceDocId]]))[0].n).toBe('2');
    });
  });
});

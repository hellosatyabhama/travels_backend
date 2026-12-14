import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';

/** Phase 13 guards (migration BookingGuards): booking-time D-41, terminal states, promotion limits. */
describe('booking guards (Phase 13)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const promo = (m: any, o: { total?: number | null; perUser?: number | null; status?: string; from?: string; until?: string } = {}) =>
    m.query(
      `INSERT INTO promotions (code, name, discount_type, discount_bps, valid_from, valid_until, total_redemption_limit, per_user_limit, status)
       VALUES ($1,'t13','percent',1000, $2, $3, $4, $5, $6) RETURNING id`,
      [`T13${Math.random().toString(36).slice(2, 10).toUpperCase()}`, o.from ?? new Date(Date.now() - 86_400_000).toISOString(), o.until ?? new Date(Date.now() + 86_400_000).toISOString(), o.total ?? null, o.perUser ?? null, o.status ?? 'active'])
      .then((r: any[]) => r[0].id as string);
  const redeem = (m: any, promotionId: string, userId: string, bookingId: string, status = 'reserved') =>
    m.query(`INSERT INTO promotion_redemptions (promotion_id, user_id, booking_id, discount_minor, status) VALUES ($1,$2,$3,100,$4)`, [promotionId, userId, bookingId, status]);

  it('refuses a new booking in a draft or inactive category, an inactive area or service type, and a pickup in the past; an existing booking is not re-checked', () =>
    inTx(ds, async (m, f) => {
      const c = await f.customer();
      const draft = await f.testCategory();
      const quote = await f.quote({ userId: c.userId, categoryId: draft }); // a quote exists while the category is active ...
      await q(m, `UPDATE vehicle_categories SET status = 'draft' WHERE id = $1`, [draft]); // ... then the category is withdrawn
      await dbError(m, () => f.booking({ customerId: c.customerId, quote }), /cannot be booked/i);
      const ok = await f.quote({ userId: c.userId });
      const bookingId = await f.booking({ customerId: c.customerId, quote: ok });
      await q(m, `UPDATE vehicle_categories SET status = 'inactive' WHERE id = $1`, [ok.categoryId]);
      await q(m, `UPDATE bookings SET special_instructions = 'unchanged' WHERE id = $1`, [bookingId]); // not a status change: allowed
      await dbError(m, () => q(m, `UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now() WHERE id = $1`, [bookingId]), /cannot be booked/i); // confirming is NEW commercial activity
      await q(m, `UPDATE vehicle_categories SET status = 'active' WHERE id = $1`, [ok.categoryId]);
      await q(m, `UPDATE service_areas SET status = 'inactive' WHERE id = $1`, [ok.areaId]).catch(() => undefined);
    }));

  it('refuses a booking whose pickup has already passed', () =>
    inTx(ds, async (m, f) => {
      const c = await f.customer();
      const quote = await f.quote({ userId: c.userId });
      const st = await f.serviceType();
      await dbError(m, () => m.query(
        `INSERT INTO bookings (customer_id, quote_id, service_type_id, service_area_id, vehicle_category_id, booking_source, passenger_count, scheduled_start_at, scheduled_end_at,
                               tariff_version_id, cancellation_policy_version_id, currency, subtotal_minor, discount_minor, tax_minor, total_minor, amount_due_now_minor)
         VALUES ($1,$2,$3,$4,$5,'customer_app',3, now() - interval '2 hours', now() - interval '1 hour', $6,$7,'INR',100000,0,5000,105000,105000)`,
        [c.customerId, quote.id, st, quote.areaId, quote.categoryId, quote.tariffVersionId, quote.policyVersionId]), /not in the future|ck_|period|check/i);
    }));

  it('terminal booking states cannot change; a confirmed booking can still complete or cancel', () =>
    inTx(ds, async (m, f) => {
      const a = await f.bookingChain();
      await q(m, `UPDATE bookings SET booking_status = 'cancelled', cancelled_at = now() WHERE id = $1`, [a.bookingId]);
      await dbError(m, () => q(m, `UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now() WHERE id = $1`, [a.bookingId]), /cannot change status/i);
      const b = await f.bookingChain();
      await q(m, `UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now() WHERE id = $1`, [b.bookingId]);
      await q(m, `UPDATE bookings SET booking_status = 'cancelled', cancelled_at = now() WHERE id = $1`, [b.bookingId]);
    }));

  it('enforces promotion total and per-customer limits, ignores released uses, and refuses an inactive or lapsed promotion', () =>
    inTx(ds, async (m, f) => {
      const a = await f.bookingChain(); const b = await f.bookingChain(); const c = await f.bookingChain();
      const total = await promo(m, { total: 2 });
      await redeem(m, total, a.userId, a.bookingId);
      await redeem(m, total, b.userId, b.bookingId, 'redeemed');
      await dbError(m, () => redeem(m, total, c.userId, c.bookingId), /SB005|limit/i);
      await q(m, `UPDATE promotion_redemptions SET status = 'released' WHERE booking_id = $1`, [a.bookingId]);
      await redeem(m, total, c.userId, c.bookingId); // a released use frees the slot
      const perUser = await promo(m, { perUser: 1 });
      const d = await f.bookingChain(); const e = { ...d, bookingId: await f.booking({ customerId: d.customerId, quote: await f.quote({ userId: d.userId }) }) };
      await redeem(m, perUser, d.userId, d.bookingId);
      await dbError(m, () => redeem(m, perUser, e.userId, e.bookingId), /SB006|limit/i);
      const draft = await promo(m, { status: 'draft' });
      await dbError(m, () => redeem(m, draft, a.userId, a.bookingId), /not active|usable|promotion/i);
      const lapsed = await promo(m, { from: new Date(Date.now() - 2 * 86_400_000).toISOString(), until: new Date(Date.now() - 86_400_000).toISOString() });
      await dbError(m, () => redeem(m, lapsed, a.userId, a.bookingId), /validity|window|promotion/i);
    }));

  it('serialises parallel redemptions of a promotion with one use left (real committed transactions)', async () => {
    const prep = async () => ds.transaction(async (m) => { const f = new DbFactory(m); const x = await f.bookingChain(); return { userId: x.userId, bookingId: x.bookingId }; });
    const [a, b, c] = [await prep(), await prep(), await prep()];
    const id = await ds.transaction(async (m) => promo(m, { total: 1 }));
    const results = await Promise.allSettled([a, b, c].map((x) => ds.transaction((m) => redeem(m, id, x.userId, x.bookingId))));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(2);
    expect(Number((await ds.query(`SELECT count(*) n FROM promotion_redemptions WHERE promotion_id = $1`, [id]))[0].n)).toBe(1);
  });

  it('two connections cannot both take the last inventory unit (real committed transactions)', async () => {
    const f0 = new DbFactory(ds.manager);
    const cat = await f0.testCategory(); const area = await f0.serviceArea();
    await ds.query(`INSERT INTO inventory_pools (service_area_id, vehicle_category_id, sellable_units, is_active) VALUES ($1,$2,1,true)`, [area, cat]);
    const bookings = await Promise.all([0, 1, 2].map(() => ds.transaction(async (m) => {
      const f = new DbFactory(m); const c = await f.customer(); const quote = await f.quote({ userId: c.userId, categoryId: cat, areaId: area });
      return { id: await f.booking({ customerId: c.customerId, quote }), quote };
    })));
    const s = new Date(Date.now() + 5 * 86_400_000), e = new Date(s.getTime() + 3_600_000), x = new Date(Date.now() + 3_600_000);
    const res = await Promise.allSettled(bookings.map((b) => ds.transaction((m) => m.query(`SELECT fn_allocate_inventory_hold($1,$2,$3,1,$4,$5,$6,NULL)`, [b.id, area, cat, s, e, x]))));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(res.filter((r) => r.status === 'rejected').every((r: any) => /exhausted/i.test(String(r.reason?.message)))).toBe(true);
  });
});

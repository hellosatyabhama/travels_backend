import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';

/**
 * Raw-SQL factory producing minimally valid rows for database integration
 * tests. It deliberately bypasses services so tests exercise the DATABASE
 * constraints. Not used by application code.
 */
export const rnd = (n = 6) => randomBytes(n).toString('hex').toUpperCase().slice(0, n);
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const iso = (d: Date) => d.toISOString();
const DAY = 86_400_000;

export class DbFactory {
  constructor(readonly m: EntityManager) {}

  private async one<T = any>(sql: string, params: unknown[] = []): Promise<T> {
    const rows = await this.m.query(sql, params);
    return rows[0] as T;
  }

  // ── identity ──
  async user(o: { accountType?: string; email?: string | null; mobile?: string | null; source?: string; status?: string } = {}): Promise<string> {
    const accountType = o.accountType ?? 'customer';
    const source = o.source ?? (accountType === 'staff' ? 'admin_provisioned' : 'self_registration');
    const email = o.email === undefined ? `u-${rnd(10).toLowerCase()}@example.test` : o.email;
    const mobile = o.mobile === undefined && email === null ? `+9198${Math.floor(10000000 + Math.random() * 89999999)}` : o.mobile ?? null;
    const r = await this.one(
      `INSERT INTO users (account_type, status, display_name, email, mobile_e164, provisioning_source)
       VALUES ($1, $2, 'Test User', $3, $4, $5) RETURNING id`,
      [accountType, o.status ?? 'active', email, mobile, source],
    );
    return r.id;
  }

  async staff(): Promise<string> {
    return this.user({ accountType: 'staff' });
  }

  async customer(): Promise<{ userId: string; customerId: string }> {
    const userId = await this.user();
    const r = await this.one(`INSERT INTO customer_profiles (user_id) VALUES ($1) RETURNING id`, [userId]);
    return { userId, customerId: r.id };
  }

  async file(category = 'other', uploadedBy: string | null = null): Promise<string> {
    const key = `test/${randomUUID()}`;
    const r = await this.one(
      `INSERT INTO stored_files (storage_key, original_filename, mime_type, size_bytes, sha256, category, uploaded_by)
       VALUES ($1, 'f.pdf', 'application/pdf', 100, $2, $3, $4) RETURNING id`,
      [key, sha256(key), category, uploadedBy],
    );
    return r.id;
  }

  /**
   * A stored file in the state an APPROVED document's file is always in since Phase 11.2: right category and a clean scan bound to
   * its own hash (the database refuses `under_review` / `approved` documents otherwise).
   */
  async cleanDocumentFile(category: 'vehicle_document' | 'driver_document' | 'partner_document'): Promise<string> {
    const key = `test/${randomUUID()}`;
    const r = await this.one(
      `INSERT INTO stored_files (storage_key, original_filename, mime_type, size_bytes, sha256, category, scan_status, scanned_at, scanned_sha256, scan_engine)
       VALUES ($1, 'f.pdf', 'application/pdf', 100, $2, $3, 'clean', now(), $2, 'test-factory') RETURNING id`,
      [key, sha256(key), category],
    );
    return r.id;
  }

  // ── geography / catalogue ──
  async serviceType(code = 'OUTSTATION_ONE_WAY'): Promise<string> {
    return (await this.one(`SELECT id FROM service_types WHERE code = $1`, [code])).id;
  }

  /** The seeded launch/placeholder categories are all `draft`; tests that need an assignable category pass `activate` (D-41: a draft category is never an assignment candidate). */
  /**
   * A private, ACTIVE four-passenger category for fixtures that need "some assignable category". Seeded categories (SEATER_*, the launch
   * catalogue) are left untouched, so committed e2e fixtures cannot change what the seed guarantees (draft until the business activates them).
   */
  async testCategory(): Promise<string> {
    const code = `TST_${rnd(10)}`;
    return (await this.one(
      `INSERT INTO vehicle_categories (code, name, vehicle_class, passenger_capacity, status) VALUES ($1, $1, 'other', 4, 'active') RETURNING id`, [code])).id;
  }

  async category(code = 'SEATER_4', o: { activate?: boolean } = { activate: true }): Promise<string> {
    const id = (await this.one(`SELECT id FROM vehicle_categories WHERE code = $1`, [code])).id;
    if (o.activate) await this.m.query(`UPDATE vehicle_categories SET status = 'active' WHERE id = $1 AND status = 'draft'`, [id]);
    return id;
  }

  async serviceArea(): Promise<string> {
    const country = await this.one(`SELECT id FROM countries WHERE iso2 = 'IN'`);
    const state = await this.one(
      `INSERT INTO states (country_id, name) VALUES ($1, $2) RETURNING id`,
      [country.id, `State ${rnd(8)}`],
    );
    const city = await this.one(
      `INSERT INTO cities (state_id, name) VALUES ($1, $2) RETURNING id`,
      [state.id, `City ${rnd(8)}`],
    );
    const area = await this.one(
      `INSERT INTO service_areas (city_id, code, name, boundary, status)
       VALUES ($1, $2, 'Test area', ST_Multi(ST_MakeEnvelope($3::float8, $4::float8, $3::float8 + 0.005, $4::float8 + 0.005, 4326)), 'active')
       RETURNING id`,
      // A unique 0.005-degree cell per call: two ACTIVE areas may not overlap (trg_service_areas_no_overlap), and one test often needs several.
      [city.id, `T_${rnd(8)}`, 100 + Math.floor(Math.random() * 6000) / 100, -50 + Math.floor(Math.random() * 9000) / 100],
    );
    return area.id;
  }

  async place(name = `Place ${rnd(6)}`, lng = 77.6, lat = 12.95): Promise<string> {
    const r = await this.one(
      `INSERT INTO places (place_type, name, location) VALUES ('landmark', $1, ST_SetSRID(ST_MakePoint($2, $3), 4326)) RETURNING id`,
      [name, lng, lat],
    );
    return r.id;
  }

  // ── fleet ──
  async vehicle(o: { categoryId?: string; partnerId?: string | null; status?: string } = {}): Promise<string> {
    const categoryId = o.categoryId ?? (await this.testCategory());
    const r = await this.one(
      `INSERT INTO vehicles (registration_number, fleet_partner_id, vehicle_category_id, manufacturer, model, manufacturing_year, seating_capacity, status)
       VALUES ($1, $2, $3, 'TestMake', 'TestModel', 2022, 4, $4) RETURNING id`,
      [`KA01${rnd(6)}`, o.partnerId ?? null, categoryId, o.status ?? 'active'],
    );
    return r.id;
  }

  /**
   * Test data only: an approved licence-class rule from `licenceClass` to EVERY vehicle class. Production has no such rule (official
   * mappings are a business decision); the assignment guard refuses a pair without one.
   */
  async licenceRules(licenceClass = 'TESTCLASS'): Promise<void> {
    const approver = await this.staff();
    for (const vc of ['hatchback', 'sedan', 'suv', 'mpv', 'van', 'tempo_traveller', 'mini_bus', 'motorcycle', 'scooter', 'other']) {
      await this.m.query(
        `INSERT INTO licence_vehicle_class_rules (licence_class, vehicle_class, status, approved_by, approved_at, source_reference)
         VALUES ($1, $2, 'active', $3, now(), 'test data') ON CONFLICT DO NOTHING`,
        [licenceClass, vc, approver],
      );
    }
  }

  /**
   * `eligible:false` yields a driver that is not approved (suspended): eligibility is evaluated from the facts, the stored flag is only a cache.
   * `partnerId` places the driver under a fleet partner (default: platform-owned, like the default vehicle).
   */
  async driver(o: { eligible?: boolean; partnerId?: string | null; licenceClass?: string | null } = {}): Promise<{ userId: string; driverId: string }> {
    const userId = await this.user({ accountType: 'driver' });
    const approver = await this.staff();
    const eligible = o.eligible ?? true;
    const hash = sha256(randomUUID());
    const licenceClass = o.licenceClass === undefined ? 'TESTCLASS' : o.licenceClass;
    if (o.licenceClass === undefined) await this.licenceRules(licenceClass as string); // only the default test class gets rules; an explicit class is the caller's to configure
    const r = await this.one(
      `INSERT INTO driver_profiles (user_id, fleet_partner_id, licence_number_encrypted, licence_number_hash, licence_number_last4, licence_class, licence_valid_until,
                                    approval_status, eligibility_status, approved_by, approved_at)
       VALUES ($1, $2, 'v1:ciphertext', $3, '1234', $4, CURRENT_DATE + 365, $5, $6, $7, now()) RETURNING id`,
      [userId, o.partnerId ?? null, hash, licenceClass, eligible ? 'approved' : 'suspended', eligible ? 'eligible' : 'ineligible', approver],
    );
    return { userId, driverId: r.id };
  }

  /** Approves every required, assignment-blocking document type for a vehicle or driver. */
  async approveRequiredDocuments(owner: { vehicleId?: string; driverId?: string }, validUntil: Date = new Date(Date.now() + 400 * DAY)): Promise<void> {
    const ownerType = owner.vehicleId ? 'vehicle' : 'driver';
    // Vehicles: the assignment-blocking types. Drivers: EVERY required type (the driver evaluator, fn_driver_blocking_gaps, requires all of them).
    const types = await this.m.query(
      `SELECT id FROM document_types WHERE owner_type = $1 AND is_required AND (blocks_assignment_when_expired OR $1 = 'driver') AND status = 'active'`,
      [ownerType],
    );
    const reviewer = await this.staff();
    for (const t of types) {
      const fileId = await this.cleanDocumentFile(owner.vehicleId ? 'vehicle_document' : 'driver_document');
      if (owner.vehicleId) {
        await this.m.query(
          `INSERT INTO vehicle_documents (vehicle_id, document_type_id, file_id, expires_on, status, reviewed_by, reviewed_at)
           VALUES ($1, $2, $3, $4, 'approved', $5, now())`,
          [owner.vehicleId, t.id, fileId, validUntil.toISOString().slice(0, 10), reviewer],
        );
      } else {
        await this.m.query(
          `INSERT INTO driver_documents (driver_id, document_type_id, file_id, expires_on, status, reviewed_by, reviewed_at)
           VALUES ($1, $2, $3, $4, 'approved', $5, now())`,
          [owner.driverId, t.id, fileId, validUntil.toISOString().slice(0, 10), reviewer],
        );
      }
    }
  }

  // ── pricing / policy ──
  async tariffVersion(o: { areaId?: string; categoryId?: string } = {}): Promise<string> {
    const plan = await this.one(
      `INSERT INTO tariff_plans (code, name, service_type_id, service_area_id, vehicle_category_id)
       VALUES ($1, 'Test plan', $2, $3, $4) RETURNING id`,
      [`TP_${rnd(8)}`, await this.serviceType(), o.areaId ?? null, o.categoryId ?? null],
    );
    const v = await this.one(
      `INSERT INTO tariff_versions (tariff_plan_id, version_number, status, effective_from, published_at, content_sha256)
       VALUES ($1, 1, 'published', now() - interval '1 day', now(), $2) RETURNING id`,
      [plan.id, sha256(plan.id)],
    );
    return v.id;
  }

  async policyVersion(type = 'cancellation'): Promise<string> {
    const def = await this.one(
      `INSERT INTO policy_definitions (code, policy_type, name) VALUES ($1, $2, 'Test policy') RETURNING id`,
      [`PD_${rnd(8)}`, type],
    );
    const v = await this.one(
      `INSERT INTO policy_versions (policy_definition_id, version_number, status, effective_from, published_at, content_sha256)
       VALUES ($1, 1, 'published', now() - interval '1 day', now(), $2) RETURNING id`,
      [def.id, sha256(def.id)],
    );
    return v.id;
  }

  // ── quote / booking ──
  async quote(o: { userId: string; categoryId?: string; areaId?: string; passengers?: number; expiresInMs?: number; withComponents?: boolean } ): Promise<{
    id: string; areaId: string; categoryId: string; tariffVersionId: string; policyVersionId: string; pickupAt: Date; endAt: Date;
  }> {
    const categoryId = o.categoryId ?? (await this.testCategory());
    const areaId = o.areaId ?? (await this.serviceArea());
    const tariffVersionId = await this.tariffVersion({ areaId, categoryId });
    const policyVersionId = await this.policyVersion();
    const pickupAt = new Date(Date.now() + 2 * DAY);
    const endAt = new Date(pickupAt.getTime() + 8 * 3600_000);
    const q = await this.one(
      `INSERT INTO quotes (user_id, service_type_id, service_area_id, vehicle_category_id, pickup_at, estimated_end_at, passenger_count,
                           tariff_version_id, cancellation_policy_version_id, currency, subtotal_minor, discount_minor, tax_minor,
                           total_minor, amount_due_now_minor, expires_at, price_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'INR', 100000, 0, 5000, 105000, 105000, now() + ($10 || ' milliseconds')::interval, $11)
       RETURNING id`,
      [o.userId, await this.serviceType(), areaId, categoryId, iso(pickupAt), iso(endAt), o.passengers ?? 3, tariffVersionId,
        policyVersionId, String(o.expiresInMs ?? 3600_000), sha256(randomUUID())],
    );
    if (o.withComponents !== false) {
      await this.quoteComponents(q.id);
    }
    return { id: q.id, areaId, categoryId, tariffVersionId, policyVersionId, pickupAt, endAt };
  }

  private async component(code: string): Promise<string> {
    return (await this.one(`SELECT id FROM pricing_components WHERE code = $1`, [code])).id;
  }

  async quoteComponents(quoteId: string): Promise<void> {
    for (const [code, kind, amount] of [['base_fare', 'charge', 100000], ['tax', 'tax', 5000]] as const) {
      await this.m.query(
        `INSERT INTO quote_fare_components (quote_id, pricing_component_id, line_kind, charge_status, description, unit_amount_minor, amount_minor)
         VALUES ($1, $2, $3, 'included', $4, $5, $5)`,
        [quoteId, await this.component(code), kind, code, amount],
      );
    }
  }

  async booking(o: { customerId: string; quote: Awaited<ReturnType<DbFactory['quote']>>; passengers?: number }): Promise<string> {
    const q = o.quote;
    const b = await this.one(
      `INSERT INTO bookings (customer_id, quote_id, service_type_id, service_area_id, vehicle_category_id, booking_source, passenger_count,
                             scheduled_start_at, scheduled_end_at, tariff_version_id, cancellation_policy_version_id, currency,
                             subtotal_minor, discount_minor, tax_minor, total_minor, amount_due_now_minor)
       VALUES ($1, $2, $3, $4, $5, 'customer_app', $6, $7, $8, $9, $10, 'INR', 100000, 0, 5000, 105000, 105000) RETURNING id`,
      [o.customerId, q.id, await this.serviceType(), q.areaId, q.categoryId, o.passengers ?? 3, iso(q.pickupAt), iso(q.endAt),
        q.tariffVersionId, q.policyVersionId],
    );
    for (const [code, kind, amount] of [['base_fare', 'charge', 100000], ['tax', 'tax', 5000]] as const) {
      await this.m.query(
        `INSERT INTO booking_fare_components (booking_id, pricing_component_id, line_kind, charge_status, description, unit_amount_minor, amount_minor)
         VALUES ($1, $2, $3, 'included', $4, $5, $5)`,
        [b.id, await this.component(code), kind, code, amount],
      );
    }
    return b.id;
  }

  /** Full chain customer → quote → booking inside the caller's transaction. */
  async bookingChain(o: { passengers?: number } = {}) {
    const customer = await this.customer();
    const quote = await this.quote({ userId: customer.userId, passengers: o.passengers });
    const bookingId = await this.booking({ customerId: customer.customerId, quote, passengers: o.passengers });
    return { ...customer, quote, bookingId };
  }

  // ── payments ──
  async paymentOrder(bookingId: string, amount = 105000): Promise<string> {
    const r = await this.one(
      `INSERT INTO payment_orders (booking_id, purpose, amount_minor, currency, provider, provider_order_id)
       VALUES ($1, 'full', $2, 'INR', 'testpay', $3) RETURNING id`,
      [bookingId, amount, `order_${rnd(10)}`],
    );
    return r.id;
  }

  async capture(orderId: string, amount = 105000, providerTxn = `txn_${rnd(12)}`): Promise<string> {
    const r = await this.one(
      `INSERT INTO payment_transactions (payment_order_id, direction, transaction_type, amount_minor, currency, status, provider, provider_transaction_id)
       VALUES ($1, 'inbound', 'capture', $2, 'INR', 'succeeded', 'testpay', $3) RETURNING id`,
      [orderId, amount, providerTxn],
    );
    return r.id;
  }
}

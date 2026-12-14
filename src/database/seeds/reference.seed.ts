import type { DataSource, EntityManager } from 'typeorm';
import { ROLES, PERMISSIONS, ROLE_PERMISSIONS } from './data/rbac.data';
import {
  COUNTRIES,
  DOCUMENT_TYPES,
  NOTIFICATION_TEMPLATES,
  PRICING_COMPONENTS,
  SERVICE_TYPES,
  SETTINGS,
  SUPPORT_CATEGORIES,
  VEHICLE_CATEGORIES,
} from './data/reference.data';

export interface SeedReport {
  roles: number;
  permissions: number;
  rolePermissions: number;
  serviceTypes: number;
  vehicleCategories: number;
  documentTypes: number;
  supportCategories: number;
  pricingComponents: number;
  notificationTemplates: number;
  settings: number;
  countries: number;
}

/**
 * Idempotent, production-safe reference seeding. Every statement is an
 * INSERT ... ON CONFLICT keyed by a natural code, so re-running never creates
 * duplicates. Seeding is additive: it never deletes or overwrites business
 * edits to mutable operational columns (status, display order, flags).
 */
export async function seedReferenceData(ds: DataSource): Promise<SeedReport> {
  return ds.transaction(async (m) => {
    const report: SeedReport = {
      roles: 0, permissions: 0, rolePermissions: 0, serviceTypes: 0, vehicleCategories: 0,
      documentTypes: 0, supportCategories: 0, pricingComponents: 0, notificationTemplates: 0,
      settings: 0, countries: 0,
    };

    for (const r of ROLES) {
      await m.query(
        `INSERT INTO roles (code, name, description, scope, account_type, is_system)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
           scope = EXCLUDED.scope, account_type = EXCLUDED.account_type, is_system = true`,
        [r.code, r.name, r.description, r.scope, r.accountType],
      );
      report.roles++;
    }

    for (const p of PERMISSIONS) {
      await m.query(
        `INSERT INTO permissions (code, resource, action, description) VALUES ($1, $2, $3, $4)
         ON CONFLICT (code) DO UPDATE SET description = COALESCE(EXCLUDED.description, permissions.description)`,
        [`${p.resource}:${p.action}`, p.resource, p.action, p.description ?? null],
      );
      report.permissions++;
    }

    for (const [roleCode, perms] of Object.entries(ROLE_PERMISSIONS)) {
      for (const permCode of perms) {
        const res = await m.query(
          `INSERT INTO role_permissions (role_id, permission_id)
           SELECT r.id, p.id FROM roles r, permissions p WHERE r.code = $1 AND p.code = $2
           ON CONFLICT DO NOTHING RETURNING role_id`,
          [roleCode, permCode],
        );
        report.rolePermissions += res.length;
      }
    }

    for (const c of COUNTRIES) {
      await m.query(
        `INSERT INTO countries (iso2, iso3, name, currency_code, phone_code) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (iso2) DO NOTHING`,
        [c.iso2, c.iso3, c.name, c.currency_code, c.phone_code],
      );
      report.countries++;
    }

    for (const s of SERVICE_TYPES) {
      await m.query(
        `INSERT INTO service_types (code, name, trip_type, billing_basis, requires_return, display_order)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (code) DO NOTHING`,
        [s.code, s.name, s.trip_type, s.billing_basis, s.requires_return, s.display_order],
      );
      report.serviceTypes++;
    }

    for (const v of VEHICLE_CATEGORIES) {
      await m.query(
        `INSERT INTO vehicle_categories (code, name, vehicle_class, min_passenger_capacity, passenger_capacity, ac_available, rank_order, display_order, description, operating_eligibility, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft') ON CONFLICT (code) DO NOTHING`,
        [v.code, v.name, v.vehicle_class, v.min_passenger_capacity, v.passenger_capacity, v.ac_available, v.rank_order, v.display_order, v.description, v.operating_eligibility],
      );
      report.vehicleCategories++;
    }

    for (const d of DOCUMENT_TYPES) {
      await m.query(
        `INSERT INTO document_types (code, owner_type, name, requires_expiry, is_required, blocks_assignment_when_expired, reminder_days_before_expiry)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (code) DO NOTHING`,
        [d.code, d.owner_type, d.name, d.requires_expiry, d.is_required, d.blocks_assignment_when_expired, d.reminder_days_before_expiry],
      );
      report.documentTypes++;
    }

    for (const c of SUPPORT_CATEGORIES) {
      await m.query(
        `INSERT INTO support_categories (code, name, default_priority, requires_booking, display_order)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (code) DO NOTHING`,
        [c.code, c.name, c.default_priority, c.requires_booking, c.display_order],
      );
      report.supportCategories++;
    }

    for (const c of PRICING_COMPONENTS) {
      await m.query(
        `INSERT INTO pricing_components (code, name, component_kind, default_charge_status, display_order)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (code) DO NOTHING`,
        [c.code, c.name, c.component_kind, c.default_charge_status, c.display_order],
      );
      report.pricingComponents++;
    }

    for (const t of NOTIFICATION_TEMPLATES) {
      await m.query(
        `INSERT INTO notification_templates (code, event_type, channel, name) VALUES ($1,$2,$3,$4)
         ON CONFLICT (code, channel) DO NOTHING`,
        [t.code, t.event_type, t.channel, t.name],
      );
      report.notificationTemplates++;
    }

    await seedSettings(m);
    report.settings = SETTINGS.length;
    return report;
  });
}

async function seedSettings(m: EntityManager): Promise<void> {
  for (const s of SETTINGS) {
    await m.query(
      `INSERT INTO system_settings (setting_key, scope, value_type, is_feature_flag, description)
       VALUES ($1, 'global', $2, $3, $4)
       ON CONFLICT (setting_key, COALESCE(service_area_id, '00000000-0000-0000-0000-000000000000'::uuid)) DO NOTHING`,
      [s.key, s.value_type, s.is_feature_flag, s.description],
    );
    // Initial value only: never overwrites a value an administrator has changed.
    await m.query(
      `INSERT INTO setting_versions (setting_id, version_number, value, reason)
       SELECT id, 1, $2::jsonb, 'initial reference seed' FROM system_settings
        WHERE setting_key = $1 AND scope = 'global'
       ON CONFLICT (setting_id, version_number) DO NOTHING`,
      [s.key, JSON.stringify(s.value)],
    );
  }
}

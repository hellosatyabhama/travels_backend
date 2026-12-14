import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.12: storage for application-level encrypted identifiers (envelope `sb1.<keyVersion>.<iv>.<ciphertext>.<tag>`).
 *
 *   fleet_partners.pan                     -> pan_encrypted + pan_last4
 *   {vehicle,fleet_partner,driver}_documents.document_number -> document_number_encrypted + document_number_last4
 *   driver_profiles.licence_number_*       unchanged: it already has encrypted + keyed hash + last4 columns
 *
 * The legacy plaintext columns are NOT dropped and NOT rewritten here (a migration has no access to the application keys, and no
 * plaintext may be deleted before it is verified). Instead a CHECK created NOT VALID blocks every new plaintext write: existing
 * rows are left alone, but any insert/update that carries plaintext now fails. Existing plaintext, if any, is converted by the
 * controlled utility `npm run sensitive:backfill` (dry-run by default), after which a later, separately approved migration may drop
 * the legacy columns. No plaintext exists in the development database (verified: 0 rows).
 */
export class SensitiveIdentifierColumns1796003300000 implements MigrationInterface {
  name = 'SensitiveIdentifierColumns1796003300000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE fleet_partners ADD COLUMN IF NOT EXISTS pan_encrypted TEXT, ADD COLUMN IF NOT EXISTS pan_last4 VARCHAR(4)`);
    await q.query(`ALTER TABLE fleet_partners ADD CONSTRAINT ck_fleet_partners_pan_encrypted_all_or_none CHECK ((pan_encrypted IS NULL) = (pan_last4 IS NULL))`);
    await q.query(`ALTER TABLE fleet_partners ADD CONSTRAINT ck_fleet_partners_no_plaintext_pan CHECK (pan IS NULL) NOT VALID`);
    for (const t of ['vehicle_documents', 'fleet_partner_documents', 'driver_documents']) {
      await q.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS document_number_encrypted TEXT, ADD COLUMN IF NOT EXISTS document_number_last4 VARCHAR(4)`);
      await q.query(`ALTER TABLE ${t} ADD CONSTRAINT ck_${t}_document_number_last4_needs_value CHECK (document_number_last4 IS NULL OR document_number_encrypted IS NOT NULL)`);
      await q.query(`ALTER TABLE ${t} ADD CONSTRAINT ck_${t}_no_plaintext_document_number CHECK (document_number IS NULL) NOT VALID`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    // Reverting discards ciphertext (it cannot be turned back into plaintext without the keys); acceptable only before any value is stored.
    for (const t of ['vehicle_documents', 'fleet_partner_documents', 'driver_documents']) {
      await q.query(`ALTER TABLE ${t} DROP CONSTRAINT IF EXISTS ck_${t}_no_plaintext_document_number, DROP CONSTRAINT IF EXISTS ck_${t}_document_number_last4_needs_value`);
      await q.query(`ALTER TABLE ${t} DROP COLUMN IF EXISTS document_number_last4, DROP COLUMN IF EXISTS document_number_encrypted`);
    }
    await q.query(`ALTER TABLE fleet_partners DROP CONSTRAINT IF EXISTS ck_fleet_partners_no_plaintext_pan, DROP CONSTRAINT IF EXISTS ck_fleet_partners_pan_encrypted_all_or_none`);
    await q.query(`ALTER TABLE fleet_partners DROP COLUMN IF EXISTS pan_last4, DROP COLUMN IF EXISTS pan_encrypted`);
  }
}

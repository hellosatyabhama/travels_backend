import type { MigrationSpec, TableSpec } from '../types';

const docCols = (owner: string, ownerTable: string) => [
  `${owner} uuid fk=${ownerTable}`,
  'document_type_id uuid fk=document_types',
  'document_number varchar(100) null sec', // LEGACY plaintext: writes are blocked by ck no_plaintext_document_number (Phase 11.12); dropped by a later, approved migration
  'document_number_encrypted text null sec', // sb1 envelope (AES-256-GCM), see docs/fleet/sensitive-data-encryption.md
  'document_number_last4 varchar(4) null',
  'file_id uuid fk=stored_files',
  'issued_on date null',
  'expires_on date null',
  "status text in=uploaded|under_review|approved|rejected|expired|superseded d='uploaded'",
  'reviewed_by uuid null fk=users:setnull',
  'reviewed_at timestamptz null',
  'rejection_reason text null',
];

const docChecks = [
  'validity_order: expires_on IS NULL OR issued_on IS NULL OR expires_on >= issued_on',
  `review_complete: status NOT IN ('approved','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)`,
  `rejection_has_reason: status <> 'rejected' OR rejection_reason IS NOT NULL`,
  'no_plaintext_document_number: document_number IS NULL',
  'document_number_last4_needs_value: document_number_last4 IS NULL OR document_number_encrypted IS NOT NULL',
];

const docTable = (name: string, cls: string, owner: string, ownerTable: string, desc: string): TableSpec => ({
  name, cls, module: 'documents', kind: 'master', std: 'cu', desc,
  cols: docCols(owner, ownerTable),
  ck: docChecks,
  ix: [
    `u:one_approved_per_type: ${owner}, document_type_id | status = 'approved'`,
    `owner_status: ${owner}, status`,
    'expiry: expires_on | status = \'approved\' AND expires_on IS NOT NULL',
    'u:file: file_id',
  ],
  // Phase 11.2 (migration DocumentEngine): one file backs one document, never replaced, clean scan before review.
  sql: [
    ...(name === 'fleet_partner_documents' ? [`CREATE FUNCTION fn_document_file_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE f stored_files%ROWTYPE; expected text; n int;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.file_id IS DISTINCT FROM OLD.file_id THEN
    RAISE EXCEPTION 'the file of a document cannot be replaced; submit a new document (new scan cycle)' USING ERRCODE = 'check_violation';
  END IF;
  expected := CASE TG_TABLE_NAME WHEN 'vehicle_documents' THEN 'vehicle_document' WHEN 'driver_documents' THEN 'driver_document' ELSE 'partner_document' END;
  IF TG_OP = 'INSERT' THEN
    -- row lock: serialises concurrent attempts to attach the same file (even to different document tables)
    SELECT * INTO f FROM stored_files WHERE id = NEW.file_id FOR UPDATE;
    IF NOT FOUND OR f.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'document file does not exist' USING ERRCODE = 'check_violation';
    END IF;
    IF f.category <> expected THEN
      RAISE EXCEPTION 'file category % cannot back a % record', f.category, TG_TABLE_NAME USING ERRCODE = 'check_violation';
    END IF;
    SELECT (SELECT count(*) FROM vehicle_documents WHERE file_id = NEW.file_id)
         + (SELECT count(*) FROM driver_documents WHERE file_id = NEW.file_id)
         + (SELECT count(*) FROM fleet_partner_documents WHERE file_id = NEW.file_id) INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'file is already attached to a document' USING ERRCODE = 'unique_violation';
    END IF;
  ELSE
    SELECT * INTO f FROM stored_files WHERE id = NEW.file_id;
  END IF;
  IF NEW.status IN ('under_review','approved') AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
    IF f.scan_status <> 'clean' OR f.scanned_sha256 IS DISTINCT FROM f.sha256 THEN
      RAISE EXCEPTION 'a document cannot be % until its file has a clean scan result for its current content', NEW.status USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END 
$$`] : []),
    `CREATE TRIGGER trg_${name}_file_guard BEFORE INSERT OR UPDATE ON ${name} FOR EACH ROW EXECUTE FUNCTION fn_document_file_guard()`,
  ],
});

export const m05: MigrationSpec = {
  frozen: true,
  ts: 1796000500000,
  name: 'FleetDriversVehicles',
  batch: '8.4',
  tables: [
    {
      name: 'fleet_partners', module: 'fleet', kind: 'master', std: 'cud',
      desc: 'Fleet operators (individual or business). Self-service portal is a future phase.',
      cols: [
        'partner_type text in=individual|business',
        'legal_name varchar(200)',
        'trade_name varchar(200) null',
        'gstin varchar(15) null',
        'pan varchar(10) null sec', // LEGACY plaintext: writes are blocked by ck no_plaintext_pan (Phase 11.12)
        'pan_encrypted text null sec',
        'pan_last4 varchar(4) null',
        'contact_name varchar(150)',
        'contact_email citext null',
        'contact_phone phone',
        "operational_status text in=inactive|active|suspended d='inactive'",
        "approval_status text in=pending|approved|rejected|suspended d='pending'",
        'self_service_enabled boolean d=false',
        'approved_by uuid null fk=users:setnull',
        'approved_at timestamptz null',
      ],
      ck: [
        `gstin_format: gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'`,
        `pan_format: pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'`,
        'no_plaintext_pan: pan IS NULL',
        'pan_encrypted_all_or_none: (pan_encrypted IS NULL) = (pan_last4 IS NULL)',
        `approved_has_actor: approval_status <> 'approved' OR (approved_at IS NOT NULL AND approved_by IS NOT NULL)`,
        `active_requires_approval: operational_status <> 'active' OR approval_status = 'approved'`,
      ],
      ix: ['u:gstin_live: gstin | gstin IS NOT NULL AND deleted_at IS NULL', 'approval: approval_status | deleted_at IS NULL'],
    },
    {
      name: 'fleet_partner_users', module: 'fleet', kind: 'association',
      desc: 'Membership of platform users in a fleet partner organisation.',
      cols: [
        'partner_id uuid fk=fleet_partners',
        'user_id uuid fk=users',
        'membership_role text in=owner|manager|staff',
        'is_active boolean d=true',
      ],
      ix: ['u:partner_user: partner_id, user_id', 'user: user_id'],
    },
    {
      name: 'fleet_partner_addresses', module: 'fleet', kind: 'master', std: 'cud',
      desc: 'Registered / operating / billing addresses of a partner.',
      cols: [
        'partner_id uuid fk=fleet_partners',
        'address_type text in=registered|operating|billing',
        'line1 varchar(200)',
        'line2 varchar(200) null',
        'city varchar(100)',
        'state_name varchar(100) null',
        'postal_code varchar(12) null',
        "country_code char(2) d='IN'",
        'location geo:Point null',
        'is_primary boolean d=false',
      ],
      ix: [
        'u:one_primary_per_type: partner_id, address_type | is_primary AND deleted_at IS NULL',
        'gist:location: location | location IS NOT NULL',
      ],
    },
    {
      name: 'document_types', module: 'documents', kind: 'configuration',
      desc: 'Document type catalogue (registration, insurance, licence ...). Seeded reference data.',
      cols: [
        'code varchar(60) uq',
        'owner_type text in=vehicle|driver|fleet_partner',
        'name varchar(150)',
        'requires_expiry boolean d=true',
        'is_required boolean d=true',
        'blocks_assignment_when_expired boolean d=true',
        'reminder_days_before_expiry int null',
        "status text in=active|inactive d='active'",
      ],
    },
    {
      name: 'vehicles', module: 'vehicles', kind: 'master', std: 'cud',
      desc: 'Concrete vehicles. Document validity is derived from approved vehicle_documents.',
      cols: [
        'registration_number varchar(20)',
        'fleet_partner_id uuid null fk=fleet_partners',
        'vehicle_category_id uuid fk=vehicle_categories',
        'service_area_id uuid null fk=service_areas',
        'manufacturer varchar(80)',
        'model varchar(80)',
        'manufacturing_year smallint',
        'color varchar(40) null',
        'seating_capacity smallint',
        'large_luggage_capacity smallint nn d=0',
        'small_luggage_capacity smallint nn d=0',
        'ac_available boolean d=true',
        "status text in=pending_approval|active|inactive|maintenance|suspended|retired d='pending_approval'",
        'primary_photo_file_id uuid null fk=stored_files:setnull',
      ],
      ck: [
        `registration_format: registration_number ~ '^[A-Z0-9]{6,20}$'`,
        'year_range: manufacturing_year BETWEEN 1990 AND 2100',
        'seating_range: seating_capacity BETWEEN 1 AND 16',
      ],
      ix: [
        'u:registration_live: registration_number | deleted_at IS NULL',
        'partner_status: fleet_partner_id, status | deleted_at IS NULL',
        'area_category_status: service_area_id, vehicle_category_id, status | deleted_at IS NULL',
      ],
    },
    docTable('vehicle_documents', 'VehicleDocument', 'vehicle_id', 'vehicles', 'Vehicle compliance documents (registration, insurance, fitness, permit).'),
    docTable('fleet_partner_documents', 'FleetPartnerDocument', 'partner_id', 'fleet_partners', 'Partner KYC / business documents.'),
    {
      name: 'vehicle_status_history', module: 'vehicles', kind: 'historical', std: '', appendOnly: true,
      desc: 'Append-only vehicle status transitions.',
      cols: [
        'vehicle_id uuid fk=vehicles',
        'from_status text null',
        'to_status text',
        'reason text null',
        'changed_by uuid null fk=users',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['vehicle_time: vehicle_id, occurred_at DESC'],
    },
    {
      name: 'vehicle_photos', module: 'vehicles', kind: 'association', std: 'cu',
      desc: 'Vehicle photo gallery (Phase 11.9). AUTHORITATIVE primary-photo state: vehicles.primary_photo_file_id is a mirror written only by the sync trigger.',
      cols: [
        'vehicle_id uuid fk=vehicles',
        'file_id uuid fk=stored_files uq',
        'position smallint nn d=0',
        'is_primary boolean d=false',
      ],
      ix: [
        'u:one_primary_per_vehicle: vehicle_id | is_primary',
        'vehicle_order: vehicle_id, position',
      ],
      sql: [
        `CREATE FUNCTION fn_vehicle_photo_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
         DECLARE f stored_files%ROWTYPE;
         BEGIN
           IF TG_OP = 'UPDATE' AND NEW.file_id IS DISTINCT FROM OLD.file_id THEN
             RAISE EXCEPTION 'the file of a vehicle photo cannot be replaced' USING ERRCODE = 'check_violation';
           END IF;
           IF TG_OP = 'UPDATE' AND NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id THEN
             RAISE EXCEPTION 'a vehicle photo cannot move to another vehicle' USING ERRCODE = 'check_violation';
           END IF;
           IF TG_OP = 'INSERT' THEN
             SELECT * INTO f FROM stored_files WHERE id = NEW.file_id FOR UPDATE;
             IF NOT FOUND OR f.deleted_at IS NOT NULL THEN
               RAISE EXCEPTION 'photo file does not exist' USING ERRCODE = 'check_violation';
             END IF;
             IF f.category <> 'vehicle_photo' THEN
               RAISE EXCEPTION 'file category % cannot back a vehicle photo', f.category USING ERRCODE = 'check_violation';
             END IF;
           END IF;
           RETURN NEW;
         END $$`,
        `CREATE TRIGGER trg_vehicle_photos_guard BEFORE INSERT OR UPDATE ON vehicle_photos FOR EACH ROW EXECUTE FUNCTION fn_vehicle_photo_guard()`,
        `CREATE FUNCTION fn_vehicle_photo_sync_primary() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
         BEGIN
           IF TG_OP <> 'INSERT' THEN
             UPDATE vehicles SET primary_photo_file_id = (SELECT file_id FROM vehicle_photos WHERE vehicle_id = OLD.vehicle_id AND is_primary) WHERE id = OLD.vehicle_id;
           END IF;
           IF TG_OP <> 'DELETE' THEN
             UPDATE vehicles SET primary_photo_file_id = (SELECT file_id FROM vehicle_photos WHERE vehicle_id = NEW.vehicle_id AND is_primary) WHERE id = NEW.vehicle_id;
           END IF;
           RETURN NULL;
         END $$`,
        `CREATE TRIGGER trg_vehicle_photos_sync_primary AFTER INSERT OR UPDATE OR DELETE ON vehicle_photos FOR EACH ROW EXECUTE FUNCTION fn_vehicle_photo_sync_primary()`,
      ],
    },
    {
      name: 'vehicle_document_policies', module: 'documents', kind: 'configuration', std: 'cu',
      desc: 'Vehicle document requirement policies (Phase 11.10, D-31). Override document_types.is_required per scope; most specific active policy wins. No statutory content is seeded.',
      cols: [
        'document_type_id uuid fk=document_types',
        'vehicle_class text null in=hatchback|sedan|suv|mpv|van|tempo_traveller|mini_bus|motorcycle|scooter|other',
        'vehicle_category_id uuid null fk=vehicle_categories',
        'state_id uuid null fk=states',
        'city_id uuid null fk=cities',
        "requirement text in=required|optional",
        'effective_from date d=CURRENT_DATE',
        'effective_until date null',
        "status text in=draft|active|retired d='draft'",
        'source_reference varchar(300) null',
        'approved_by uuid null fk=users',
        'approved_at timestamptz null',
        "validity daterange gen=daterange(effective_from,effective_until,'[]')",
        "scope_key text gen=(document_type_id::text||'|'||COALESCE(vehicle_category_id::text,'*')||'|'||COALESCE(vehicle_class,'*')||'|'||COALESCE(state_id::text,'*')||'|'||COALESCE(city_id::text,'*'))",
      ],
      ck: [
        'effective_order: effective_until IS NULL OR effective_until >= effective_from',
        `active_requires_approval: status <> 'active' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)`,
      ],
      ex: [`one_active_per_scope_period: USING gist (scope_key WITH =, validity WITH &&) WHERE (status = 'active')`],
      ix: ['lookup: document_type_id, status'],
      // Phase 11.11: the single shared evaluation of vehicle requirements/assignability (database guard AND application read these)
      sql: [
        `CREATE FUNCTION fn_vehicle_effective_requirements(p_vehicle uuid, p_on date)
RETURNS TABLE (document_type_id uuid, code text, name text, requirement text, blocking boolean, policy_id uuid, reminder_days integer)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH v AS (
    SELECT ve.id, ve.vehicle_category_id AS category_id, c.vehicle_class, ci.id AS city_id, ci.state_id
      FROM vehicles ve
      JOIN vehicle_categories c ON c.id = ve.vehicle_category_id
      LEFT JOIN service_areas sa ON sa.id = ve.service_area_id
      LEFT JOIN cities ci ON ci.id = sa.city_id
     WHERE ve.id = p_vehicle AND ve.deleted_at IS NULL
  ), pol AS (
    SELECT DISTINCT ON (p.document_type_id) p.document_type_id AS type_id, p.id AS pid, p.requirement AS req
      FROM vehicle_document_policies p, v
     WHERE p.status = 'active' AND p.validity @> p_on
       AND (p.vehicle_category_id IS NULL OR p.vehicle_category_id = v.category_id)
       AND (p.vehicle_class IS NULL OR p.vehicle_class = v.vehicle_class)
       AND (p.state_id IS NULL OR p.state_id = v.state_id)
       AND (p.city_id IS NULL OR p.city_id = v.city_id)
     ORDER BY p.document_type_id, (p.vehicle_category_id IS NOT NULL) DESC, (p.vehicle_class IS NOT NULL) DESC,
              (p.city_id IS NOT NULL) DESC, (p.state_id IS NOT NULL) DESC, p.id
  )
  SELECT dt.id, dt.code, dt.name,
         CASE WHEN pol.pid IS NOT NULL THEN pol.req WHEN dt.is_required THEN 'required' ELSE 'optional' END,
         CASE WHEN pol.pid IS NOT NULL THEN pol.req = 'required' ELSE (dt.is_required AND dt.blocks_assignment_when_expired) END,
         pol.pid, dt.reminder_days_before_expiry
    FROM document_types dt
    LEFT JOIN pol ON pol.type_id = dt.id
   WHERE dt.owner_type = 'vehicle' AND dt.status = 'active' AND EXISTS (SELECT 1 FROM v)
$$`,
        `CREATE FUNCTION fn_vehicle_document_valid(p_vehicle uuid, p_type uuid, p_on date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM vehicle_documents vd JOIN stored_files sf ON sf.id = vd.file_id
     WHERE vd.vehicle_id = p_vehicle AND vd.document_type_id = p_type AND vd.status = 'approved'
       AND (vd.expires_on IS NULL OR vd.expires_on >= p_on)
       AND sf.scan_status = 'clean' AND sf.scanned_sha256 = sf.sha256 AND sf.deleted_at IS NULL)
$$`,
        `CREATE FUNCTION fn_vehicle_blocking_gaps(p_vehicle uuid, p_doc_on date, p_policy_on date) RETURNS text[]
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT COALESCE(array_agg(r.code ORDER BY r.code), ARRAY[]::text[])
    FROM fn_vehicle_effective_requirements(p_vehicle, p_policy_on) r
   WHERE r.blocking AND NOT fn_vehicle_document_valid(p_vehicle, r.document_type_id, p_doc_on)
$$`,
        `CREATE FUNCTION fn_vehicle_assignment_blockers(p_vehicle uuid, p_doc_on date, p_policy_on date) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  b text[] := ARRAY[]::text[];
BEGIN
  SELECT ve.status, ve.seating_capacity, ve.fleet_partner_id, c.status AS cat_status, c.operating_eligibility AS cat_eligibility,
         c.min_passenger_capacity AS pmin, c.passenger_capacity AS pmax
    INTO r
    FROM vehicles ve JOIN vehicle_categories c ON c.id = ve.vehicle_category_id
   WHERE ve.id = p_vehicle AND ve.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN ARRAY['VEHICLE_NOT_FOUND']; END IF;
  IF r.status <> 'active' THEN b := array_append(b, 'VEHICLE_NOT_ACTIVE'); END IF;
  IF r.cat_eligibility <> 'eligible' THEN b := array_append(b, 'CATEGORY_COMPLIANCE_PENDING'); END IF;
  IF r.seating_capacity < COALESCE(r.pmin, 1) OR r.seating_capacity > r.pmax THEN b := array_append(b, 'SEATING_OUT_OF_CATEGORY_RANGE'); END IF;
  IF r.fleet_partner_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM fleet_partners fp WHERE fp.id = r.fleet_partner_id AND fp.deleted_at IS NULL
          AND fp.approval_status = 'approved' AND fp.operational_status = 'active') THEN
    b := array_append(b, 'PARTNER_NOT_OPERATIONAL');
  END IF;
  IF cardinality(fn_vehicle_blocking_gaps(p_vehicle, p_doc_on, p_policy_on)) > 0 THEN b := array_append(b, 'DOCUMENTS_NONCOMPLIANT'); END IF;
  RETURN b;
END
$$`,
        `CREATE FUNCTION fn_driver_document_valid(p_driver uuid, p_type uuid, p_on date, p_ignore_expiry boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM driver_documents dd JOIN stored_files sf ON sf.id = dd.file_id
     WHERE dd.driver_id = p_driver AND dd.document_type_id = p_type AND dd.status = 'approved'
       AND (p_ignore_expiry OR dd.expires_on IS NULL OR dd.expires_on >= p_on)
       AND sf.scan_status = 'clean' AND sf.scanned_sha256 = sf.sha256 AND sf.deleted_at IS NULL)
$$`,
        `CREATE FUNCTION fn_driver_blocking_gaps(p_driver uuid, p_on date) RETURNS text[]
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT COALESCE(array_agg(dt.code ORDER BY dt.code), ARRAY[]::text[])
    FROM document_types dt
   WHERE dt.owner_type = 'driver' AND dt.status = 'active' AND dt.is_required
     AND NOT fn_driver_document_valid(p_driver, dt.id, p_on, NOT dt.blocks_assignment_when_expired)
$$`,
        `CREATE FUNCTION fn_driver_eligibility_blockers(p_driver uuid, p_on date) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  b text[] := ARRAY[]::text[];
BEGIN
  SELECT dp.approval_status, dp.fleet_partner_id, dp.licence_number_hash IS NOT NULL AS has_licence, dp.licence_valid_until, u.status AS user_status
    INTO r
    FROM driver_profiles dp JOIN users u ON u.id = dp.user_id
   WHERE dp.id = p_driver AND dp.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN ARRAY['DRIVER_NOT_FOUND']; END IF;
  IF r.user_status <> 'active' THEN b := array_append(b, 'ACCOUNT_NOT_ACTIVE'); END IF;
  IF r.approval_status <> 'approved' THEN b := array_append(b, 'DRIVER_NOT_APPROVED'); END IF;
  IF NOT r.has_licence OR r.licence_valid_until IS NULL THEN
    b := array_append(b, 'LICENCE_MISSING');
  ELSIF r.licence_valid_until < p_on THEN
    b := array_append(b, 'LICENCE_EXPIRED');
  END IF;
  IF r.fleet_partner_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM fleet_partners fp WHERE fp.id = r.fleet_partner_id AND fp.deleted_at IS NULL
          AND fp.approval_status = 'approved' AND fp.operational_status = 'active') THEN
    b := array_append(b, 'PARTNER_NOT_OPERATIONAL');
  END IF;
  IF cardinality(fn_driver_blocking_gaps(p_driver, p_on)) > 0 THEN b := array_append(b, 'DOCUMENTS_NONCOMPLIANT'); END IF;
  RETURN b;
END
$$`,
      ],
    },
    {
      name: 'vehicle_maintenance_records', module: 'vehicles', kind: 'transactional',
      desc: 'Maintenance work; scheduled windows are mirrored as availability_blocks (kind=maintenance).',
      cols: [
        'vehicle_id uuid fk=vehicles',
        'maintenance_type text in=routine_service|repair|accident_repair|inspection|tyre|other',
        "status text in=scheduled|in_progress|completed|cancelled d='scheduled'",
        'scheduled_start timestamptz',
        'scheduled_end timestamptz',
        'completed_at timestamptz null',
        'odometer_km numeric(10,1) null',
        'cost_minor money null',
        'description text null',
        'created_by uuid null fk=users:setnull',
      ],
      ck: ['window_order: scheduled_end > scheduled_start'],
      ix: ['vehicle_status: vehicle_id, status', 'schedule: scheduled_start | status IN (\'scheduled\',\'in_progress\')'],
    },
    {
      name: 'driver_profiles', module: 'drivers', kind: 'master', std: 'cud',
      desc: 'Driver domain profile. Approval/eligibility is independent of authentication status.',
      cols: [
        'user_id uuid uq fk=users',
        'fleet_partner_id uuid null fk=fleet_partners',
        'licence_number_encrypted text sec null',
        'licence_number_hash sha256 sec null',
        'licence_number_last4 varchar(4) null',
        'licence_class varchar(30) null',
        'licence_issued_on date null',
        'licence_valid_until date null',
        "approval_status text in=pending_documents|under_review|approved|changes_requested|suspended|rejected d='pending_documents'",
        "eligibility_status text in=ineligible|eligible d='ineligible'",
        'eligibility_reason varchar(200) null',
        "availability_status text in=offline|online d='offline'",
        'default_vehicle_id uuid null fk=vehicles:setnull',
        'rating_average numeric(3,2) null',
        'rating_count int nn d=0',
        'date_of_birth date null',
        'approved_by uuid null fk=users:setnull',
        'approved_at timestamptz null',
      ],
      ck: [
        'rating_range: rating_average IS NULL OR rating_average BETWEEN 1 AND 5',
        `eligible_requires_approval: eligibility_status <> 'eligible' OR approval_status = 'approved'`,
        `approved_has_actor: approval_status <> 'approved' OR (approved_at IS NOT NULL AND approved_by IS NOT NULL)`,
        'licence_all_or_none: (licence_number_encrypted IS NULL) = (licence_number_hash IS NULL) AND (licence_number_hash IS NULL) = (licence_number_last4 IS NULL)',
        `review_requires_licence: approval_status IN ('pending_documents','changes_requested','rejected','suspended') OR (licence_number_hash IS NOT NULL AND licence_valid_until IS NOT NULL)`,
      ],
      ix: [
        'u:licence_hash_live: licence_number_hash | deleted_at IS NULL',
        'partner: fleet_partner_id | deleted_at IS NULL',
        "dispatchable: availability_status, eligibility_status | deleted_at IS NULL AND eligibility_status = 'eligible'",
      ],
    },
    docTable('driver_documents', 'DriverDocument', 'driver_id', 'driver_profiles', 'Driver documents (licence, ID, police verification ...).'),
    {
      name: 'driver_status_history', module: 'drivers', kind: 'historical', std: '', appendOnly: true,
      desc: 'Append-only driver approval/eligibility transitions.',
      cols: [
        'driver_id uuid fk=driver_profiles',
        'status_type text in=approval|eligibility|availability',
        'from_status text null',
        'to_status text',
        'reason text null',
        'changed_by uuid null fk=users',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['driver_time: driver_id, occurred_at DESC'],
    },
    {
      name: 'driver_vehicle_assignments', module: 'drivers', kind: 'association',
      desc: 'Standing driver-to-vehicle assignments. No overlapping active assignment per driver or vehicle.',
      cols: [
        'driver_id uuid fk=driver_profiles',
        'vehicle_id uuid fk=vehicles',
        'starts_at timestamptz',
        'ends_at timestamptz null',
        "valid_during tstzrange gen=tstzrange(starts_at,ends_at,'[)')",
        "status text in=active|ended d='active'",
        'assigned_by uuid null fk=users:setnull',
      ],
      ck: ['window_order: ends_at IS NULL OR ends_at > starts_at'],
      ex: [
        `driver_no_overlap: USING gist (driver_id WITH =, valid_during WITH &&) WHERE (status = 'active')`,
        `vehicle_no_overlap: USING gist (vehicle_id WITH =, valid_during WITH &&) WHERE (status = 'active')`,
      ],
      ix: ['vehicle: vehicle_id'],
      sql: [
        `CREATE FUNCTION fn_check_standing_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_doc_on date;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_cat uuid;
  v_cat_status text;
  v_partner uuid;
  v_found boolean;
  v_b text[];
BEGIN
  IF NEW.status <> 'active' THEN
    RETURN NEW; -- ending an assignment is never blocked
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND OLD.driver_id = NEW.driver_id AND OLD.vehicle_id = NEW.vehicle_id THEN
    RETURN NEW; -- re-saving (for example setting its end) an existing commitment is not a new assignment
  END IF;
  v_doc_on := COALESCE((NEW.ends_at AT TIME ZONE 'Asia/Kolkata')::date, v_today);
  -- LOCK ORDER (identical to booking assignments): category -> partner -> vehicle -> vehicle documents -> driver -> driver documents
  SELECT vehicle_category_id, fleet_partner_id, true INTO v_cat, v_partner, v_found FROM vehicles WHERE id = NEW.vehicle_id;
  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'vehicle % does not exist', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_cat_status FROM vehicle_categories WHERE id = v_cat FOR SHARE;
  IF v_partner IS NOT NULL THEN
    PERFORM 1 FROM fleet_partners WHERE id = v_partner FOR SHARE;
  END IF;
  PERFORM 1 FROM vehicles WHERE id = NEW.vehicle_id AND vehicle_category_id = v_cat AND fleet_partner_id IS NOT DISTINCT FROM v_partner FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vehicle % changed while it was being assigned; retry', NEW.vehicle_id USING ERRCODE = 'serialization_failure';
  END IF;
  PERFORM 1 FROM vehicle_documents WHERE vehicle_id = NEW.vehicle_id AND status = 'approved' FOR SHARE;
  PERFORM 1 FROM driver_profiles WHERE id = NEW.driver_id FOR SHARE;
  PERFORM 1 FROM driver_documents WHERE driver_id = NEW.driver_id AND status = 'approved' FOR SHARE;
  v_b := fn_assignment_pair_blockers(NEW.driver_id, NEW.vehicle_id, v_doc_on, v_today);
  IF cardinality(v_b) > 0 THEN
    RAISE EXCEPTION 'assignment refused: %', array_to_string(v_b, ',') USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF v_cat_status <> 'active' THEN
    RAISE EXCEPTION 'assignment refused: CATEGORY_NOT_ACTIVE' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE FUNCTION fn_sync_driver_default_vehicle() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- one authoritative synchronisation: driver_profiles.default_vehicle_id mirrors the driver's CURRENT standing assignment
  IF NEW.status = 'active' AND NEW.starts_at <= now() AND (NEW.ends_at IS NULL OR NEW.ends_at > now()) THEN
    UPDATE driver_profiles SET default_vehicle_id = NEW.vehicle_id WHERE id = NEW.driver_id AND default_vehicle_id IS DISTINCT FROM NEW.vehicle_id;
  ELSE
    UPDATE driver_profiles SET default_vehicle_id = NULL WHERE id = NEW.driver_id AND default_vehicle_id = NEW.vehicle_id
       AND NOT EXISTS (SELECT 1 FROM driver_vehicle_assignments a WHERE a.driver_id = NEW.driver_id AND a.id <> NEW.id AND a.vehicle_id = NEW.vehicle_id AND a.status = 'active'
                          AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now()));
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_driver_vehicle_assignments_guard BEFORE INSERT OR UPDATE OF status, driver_id, vehicle_id ON driver_vehicle_assignments FOR EACH ROW EXECUTE FUNCTION fn_check_standing_assignment()`,
        `CREATE TRIGGER trg_driver_vehicle_assignments_default_vehicle AFTER INSERT OR UPDATE ON driver_vehicle_assignments FOR EACH ROW EXECUTE FUNCTION fn_sync_driver_default_vehicle()`,
      ],
    },
    {
      name: 'licence_vehicle_class_rules', module: 'drivers', kind: 'configuration', std: 'cu',
      desc: 'Approved driving-licence class to vehicle class compatibility rules (Phase 11.18, D-30). No official mapping is seeded; no rule means incompatible.',
      cols: [
        'licence_class varchar(30)',
        'vehicle_class text in=hatchback|sedan|suv|mpv|van|tempo_traveller|mini_bus|motorcycle|scooter|other',
        'effective_from date d=CURRENT_DATE',
        'effective_until date null',
        "status text in=draft|active|retired d='draft'",
        'source_reference varchar(300) null',
        'approved_by uuid null fk=users',
        'approved_at timestamptz null',
        "validity daterange gen=daterange(effective_from,effective_until,'[]')",
        "scope_key text gen=(licence_class||'|'||vehicle_class)",
      ],
      ck: [
        'effective_order: effective_until IS NULL OR effective_until >= effective_from',
        'normalised_class: licence_class = upper(btrim(licence_class)) AND length(licence_class) >= 1',
        `active_requires_approval: status <> 'active' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)`,
      ],
      ex: [`one_active_per_pair_period: USING gist (scope_key WITH =, validity WITH &&) WHERE (status = 'active')`],
      ix: ['lookup: licence_class, vehicle_class, status'],
      sql: [
        `CREATE FUNCTION fn_licence_class_compatible(p_driver uuid, p_vehicle_class text, p_on date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT p_vehicle_class IS NOT NULL AND EXISTS (
    SELECT 1 FROM driver_profiles dp JOIN licence_vehicle_class_rules r ON r.licence_class = upper(btrim(dp.licence_class))
     WHERE dp.id = p_driver AND dp.licence_class IS NOT NULL AND r.vehicle_class = p_vehicle_class
       AND r.status = 'active' AND r.validity @> p_on)
$$`,
        `CREATE FUNCTION fn_assignment_pair_blockers(p_driver uuid, p_vehicle uuid, p_doc_on date, p_policy_on date) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  b text[];
  v record;
  d record;
BEGIN
  -- the SAME evaluators the application reads: driver (11.14), vehicle (11.11), then the rules that need both sides
  b := fn_driver_eligibility_blockers(p_driver, p_doc_on) || fn_vehicle_assignment_blockers(p_vehicle, p_doc_on, p_policy_on);
  SELECT ve.fleet_partner_id AS partner_id, c.vehicle_class INTO v
    FROM vehicles ve JOIN vehicle_categories c ON c.id = ve.vehicle_category_id WHERE ve.id = p_vehicle AND ve.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN b; END IF;
  SELECT dp.fleet_partner_id AS partner_id INTO d FROM driver_profiles dp WHERE dp.id = p_driver AND dp.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN b; END IF;
  -- D-09 / cross-partner: a driver may only be paired with a vehicle of the SAME owner. Platform-owned (NULL) pairs only with platform-owned;
  -- any mixed combination is undefined and therefore refused.
  IF v.partner_id IS DISTINCT FROM d.partner_id THEN b := array_append(b, 'PARTNER_MISMATCH'); END IF;
  -- D-30: no approved rule for (licence class, vehicle class) means compatibility cannot be established: refuse
  IF NOT fn_licence_class_compatible(p_driver, v.vehicle_class, p_policy_on) THEN b := array_append(b, 'LICENCE_CLASS_INCOMPATIBLE'); END IF;
  RETURN b;
END
$$`,
      ],
    },
    {
      name: 'driver_availability', module: 'availability', kind: 'configuration',
      desc: 'Recurring weekly working windows in local (Asia/Kolkata) time. Overnight windows are split.',
      cols: [
        'driver_id uuid fk=driver_profiles:cascade',
        'day_of_week smallint',
        'start_time time',
        'end_time time',
        'valid_from date',
        'valid_until date null',
        "validity daterange gen=daterange(valid_from,valid_until,'[]')",
      ],
      ck: [
        'dow_range: day_of_week BETWEEN 0 AND 6',
        'time_order: end_time > start_time',
        'validity_order: valid_until IS NULL OR valid_until >= valid_from',
      ],
      ex: ['one_window_per_day: USING gist (driver_id WITH =, day_of_week WITH =, validity WITH &&)'],
    },
    {
      name: 'availability_blocks', module: 'availability', kind: 'transactional',
      desc: 'Single calendar of concrete resource (vehicle/driver) occupancy: holds, bookings, buffers, maintenance, leave. Exclusion constraint prevents double booking.',
      cols: [
        'vehicle_id uuid null fk=vehicles',
        'driver_id uuid null fk=driver_profiles',
        'resource_id uuid gen=COALESCE(vehicle_id,driver_id)',
        'kind text in=hold|booked|buffer|maintenance|operator_block|leave|temporary_unavailability',
        "status text in=active|released|expired d='active'",
        'starts_at timestamptz',
        'ends_at timestamptz',
        "period tstzrange gen=tstzrange(starts_at,ends_at,'[)')",
        'expires_at timestamptz null',
        'booking_id uuid null lfk=bookings',
        'maintenance_record_id uuid null fk=vehicle_maintenance_records:setnull',
        'reason text null',
        'created_by uuid null fk=users:setnull',
        'released_at timestamptz null',
      ],
      ck: [
        'one_resource: num_nonnulls(vehicle_id, driver_id) = 1',
        'window_order: ends_at > starts_at',
        `hold_has_expiry: kind <> 'hold' OR expires_at IS NOT NULL`,
        `booking_kinds_need_booking: kind NOT IN ('hold','booked','buffer') OR booking_id IS NOT NULL`,
        `released_consistent: (status = 'active') = (released_at IS NULL)`,
      ],
      ex: [
        `no_overlap: USING gist (resource_id WITH =, (COALESCE(booking_id, id)) WITH <>, period WITH &&) WHERE (status = 'active')`,
      ],
      ix: [
        'vehicle_period: vehicle_id, starts_at | vehicle_id IS NOT NULL AND status = \'active\'',
        'driver_period: driver_id, starts_at | driver_id IS NOT NULL AND status = \'active\'',
        'booking: booking_id | booking_id IS NOT NULL',
        "expiring_holds: expires_at | kind = 'hold' AND status = 'active'",
      ],
    },
    {
      name: 'document_verifications', module: 'documents', kind: 'audit', std: '', appendOnly: true,
      desc: 'Append-only review trail for vehicle, driver and partner documents (explicit FKs, no polymorphism).',
      cols: [
        'vehicle_document_id uuid null fk=vehicle_documents',
        'driver_document_id uuid null fk=driver_documents',
        'partner_document_id uuid null fk=fleet_partner_documents',
        'action text in=submitted|review_started|approved|rejected|changes_requested|expired|superseded',
        'performed_by uuid null fk=users',
        'reason text null',
        'occurred_at timestamptz d=now()',
      ],
      ck: ['one_subject: num_nonnulls(vehicle_document_id, driver_document_id, partner_document_id) = 1'],
      ix: [
        'vehicle_doc: vehicle_document_id | vehicle_document_id IS NOT NULL',
        'driver_doc: driver_document_id | driver_document_id IS NOT NULL',
        'partner_doc: partner_document_id | partner_document_id IS NOT NULL',
      ],
    },
  ],
};

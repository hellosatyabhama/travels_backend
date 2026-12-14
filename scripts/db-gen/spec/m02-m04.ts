import type { MigrationSpec } from '../types';

// ───────────── Platform files (pulled forward: referenced by fleet, support, trips ...) ─────────────
export const m02: MigrationSpec = {
  frozen: true,
  ts: 1796000200000,
  name: 'PlatformFiles',
  batch: '8.1b (dependency: file metadata is referenced by many domains)',
  tables: [
    {
      name: 'stored_files', module: 'uploads', kind: 'master', std: 'cud',
      desc: 'Metadata for files held in private storage. Binary content is never stored in PostgreSQL.',
      cols: [
        "storage_provider text in=local|s3 d='local'",
        'storage_key varchar(500) sec',
        'original_filename varchar(255)',
        'mime_type varchar(150)',
        'size_bytes bigint pos',
        'sha256 sha256',
        'category text in=vehicle_document|driver_document|partner_document|support_attachment|trip_receipt|invoice_pdf|profile_photo|vehicle_photo|enquiry_attachment|cms_asset|other',
        'uploaded_by uuid null fk=users:setnull',
        "verification_status text in=unverified|verified|rejected d='unverified'",
        "scan_status text in=pending|clean|infected|failed|skipped d='pending'",
        'retention_until timestamptz null',
        'expires_at timestamptz null',
        "metadata jsonb d='{}'::jsonb",
        // Phase 11.2 (forward migration DocumentEngine): scan evidence bound to the exact bytes that were scanned.
        'scan_engine varchar(60) null',
        'scan_engine_version varchar(120) null',
        'scanned_at timestamptz null',
        'scanned_sha256 sha256 null',
        'scan_attempts int nn d=0',
        'scan_next_attempt_at timestamptz null',
        'scan_lease_until timestamptz null',
        'scan_failure_code varchar(60) null',
      ],
      ck: [
        `scan_clean_bound: scan_status <> 'clean' OR (scanned_at IS NOT NULL AND scanned_sha256 = sha256 AND scan_engine IS NOT NULL)`,
        `scan_infected_recorded: scan_status <> 'infected' OR (scanned_at IS NOT NULL AND scanned_sha256 = sha256)`,
        `verified_requires_clean_scan: verification_status <> 'verified' OR scan_status = 'clean'`,
        `documents_never_skip_scan: category NOT IN ('vehicle_document','driver_document','partner_document') OR scan_status <> 'skipped'`,
        `storage_key_relative: storage_key !~ '(^/|\\.\\.|^[A-Za-z]:)'`,
        `mime_format: mime_type ~ '^[a-z0-9.+-]+/[a-z0-9.+-]+$'`,
      ],
      ix: [
        'u:location: storage_provider, storage_key',
        'sha256: sha256',
        'uploader_time: uploaded_by, created_at DESC | uploaded_by IS NOT NULL',
        'category_status: category, scan_status | deleted_at IS NULL',
        "scan_due: scan_next_attempt_at | scan_status IN ('pending','failed') AND deleted_at IS NULL",
        'expiry: retention_until | retention_until IS NOT NULL AND deleted_at IS NULL',
      ],
      // Phase 11.2: file identity is immutable and scan verdicts are final (this migration is frozen; see DocumentEngine).
      sql: [
        `CREATE FUNCTION fn_stored_files_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.storage_provider IS DISTINCT FROM OLD.storage_provider OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
     OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
     OR NEW.mime_type IS DISTINCT FROM OLD.mime_type OR NEW.category IS DISTINCT FROM OLD.category THEN
    RAISE EXCEPTION 'stored file identity (location, hash, size, type, category) is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.uploaded_by IS NOT NULL AND NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by AND NEW.uploaded_by IS NOT NULL THEN
    RAISE EXCEPTION 'stored file uploader is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.scan_status IN ('clean','infected','skipped') AND (
       NEW.scan_status IS DISTINCT FROM OLD.scan_status OR NEW.scanned_sha256 IS DISTINCT FROM OLD.scanned_sha256
       OR NEW.scanned_at IS DISTINCT FROM OLD.scanned_at OR NEW.scan_engine IS DISTINCT FROM OLD.scan_engine) THEN
    RAISE EXCEPTION 'a % scan verdict is final; a changed file needs a new file record and a new scan', OLD.scan_status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END 
$$`,
        'CREATE TRIGGER trg_stored_files_guard BEFORE UPDATE ON stored_files FOR EACH ROW EXECUTE FUNCTION fn_stored_files_guard()',
      ],
    },
    {
      name: 'file_access_records', module: 'uploads', kind: 'audit', std: '', appendOnly: true,
      desc: 'Append-only log of access to stored files (no public paths are ever issued).',
      cols: [
        'file_id uuid fk=stored_files',
        'accessed_by uuid null fk=users',
        'access_type text in=upload|download|view|delete|signed_url_issued',
        'ip_address inet null',
        'correlation_id varchar(100) null',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['file_time: file_id, occurred_at DESC', 'user_time: accessed_by, occurred_at DESC | accessed_by IS NOT NULL'],
    },
  ],
};

// ───────────── Customers, addresses, consent ─────────────
export const m03: MigrationSpec = {
  frozen: true,
  ts: 1796000300000,
  name: 'CustomersConsent',
  batch: '8.2',
  tables: [
    {
      name: 'legal_documents', module: 'consent', kind: 'master',
      desc: 'Versioned legal texts (terms, privacy, cancellation policy, consents). Reused by CMS policy pages.',
      cols: [
        'doc_type text in=terms_and_conditions|privacy_policy|cancellation_refund_policy|marketing_consent|location_consent|driver_agreement',
        'version varchar(30)',
        "language varchar(10) d='en'",
        'title varchar(200)',
        'content text',
        "status text in=draft|published|retired d='draft'",
        'effective_from timestamptz',
        'effective_until timestamptz null',
        'published_at timestamptz null',
        'published_by uuid null fk=users:setnull',
        'content_sha256 sha256 null',
      ],
      ck: [
        'effective_order: effective_until IS NULL OR effective_until > effective_from',
        `published_has_timestamp: status <> 'published' OR published_at IS NOT NULL`,
      ],
      ix: ['u:doc_version: doc_type, language, version'],
      ex: [
        `no_overlapping_published: USING gist (doc_type WITH =, language WITH =, tstzrange(effective_from, effective_until, '[)') WITH &&) WHERE (status = 'published')`,
      ],
      sql: [
        `CREATE TRIGGER trg_legal_documents_locked BEFORE UPDATE OR DELETE ON legal_documents FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'effective_until', 'updated_at')`,
      ],
    },
    {
      name: 'customer_profiles', module: 'customers', kind: 'master', std: 'cud',
      desc: 'Customer domain profile linked 1:1 to a centralised user. No credentials stored here.',
      cols: [
        'user_id uuid uq fk=users',
        "profile_status text in=active|restricted|closed d='active'",
        'alternate_contact_name varchar(150) null',
        'alternate_contact_phone phone null',
        'date_of_birth date null',
        "marketing_opt_in boolean d=false",
        'deletion_requested_at timestamptz null',
        'profile_photo_file_id uuid null fk=stored_files:setnull',
      ],
      ix: ['status: profile_status | deleted_at IS NULL', 'u:profile_photo_file: profile_photo_file_id | profile_photo_file_id IS NOT NULL'],
    },
    {
      name: 'customer_status_history', module: 'customers', kind: 'historical', std: '', appendOnly: true,
      desc: 'Append-only history of customer account status changes.',
      cols: [
        'customer_id uuid fk=customer_profiles',
        'from_status text null',
        'to_status text',
        'reason text null',
        'changed_by uuid null fk=users',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['customer_time: customer_id, occurred_at DESC'],
    },
    {
      name: 'customer_preferences', module: 'customers', kind: 'configuration', noId: true,
      desc: 'Language and privacy preferences. Notification channel preferences live in notification_preferences.',
      cols: [
        'customer_id uuid pk fk=customer_profiles:cascade',
        "language varchar(10) d='en'",
        'analytics_opt_in boolean d=false',
        'location_sharing_opt_in boolean d=false',
        "default_trip_type text null in=one_way|round_trip|hourly_rental|multi_day|airport_transfer",
      ],
    },
    {
      name: 'account_deletion_requests', module: 'customers', kind: 'transactional',
      desc: 'Account deletion / erasure requests (CUS-10), subject to record-retention obligations.',
      cols: [
        'user_id uuid fk=users',
        "status text in=requested|scheduled|completed|rejected|cancelled d='requested'",
        'requested_at timestamptz d=now()',
        'scheduled_for timestamptz null',
        'completed_at timestamptz null',
        'decided_by uuid null fk=users',
        'reason text null',
      ],
      ix: [
        "u:one_open_per_user: user_id | status IN ('requested','scheduled')",
        'status_time: status, requested_at',
      ],
    },
    {
      name: 'consent_records', module: 'consent', kind: 'audit', std: '', appendOnly: true,
      desc: 'Append-only consent grants and withdrawals against a specific legal document version.',
      cols: [
        'user_id uuid fk=users',
        'legal_document_id uuid fk=legal_documents',
        'action text in=granted|withdrawn',
        "source text in=app|web|admin|import d='app'",
        'ip_address inet null',
        'user_agent text null',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['user_doc_time: user_id, legal_document_id, occurred_at DESC', 'document: legal_document_id'],
    },
    {
      name: 'customer_addresses', module: 'addresses', kind: 'master', std: 'cud',
      desc: 'Saved customer addresses with validated coordinates.',
      cols: [
        'customer_id uuid fk=customer_profiles',
        'label text in=home|work|airport|hotel|custom',
        'custom_label varchar(60) null',
        'line1 varchar(200)',
        'line2 varchar(200) null',
        'landmark varchar(200) null',
        'city varchar(100)',
        'state_name varchar(100) null',
        'postal_code varchar(12) null',
        "country_code char(2) d='IN'",
        'location geo:Point',
        'place_ref varchar(200) null',
        'contact_name varchar(150) null',
        'contact_phone phone null',
        'is_default boolean d=false',
      ],
      ck: [
        `custom_label_required: label <> 'custom' OR custom_label IS NOT NULL`,
        `country_code_upper: country_code ~ '^[A-Z]{2}$'`,
      ],
      ix: [
        'u:one_default_per_customer: customer_id | is_default AND deleted_at IS NULL',
        'customer_live: customer_id | deleted_at IS NULL',
      ],
    },
  ],
};

// ───────────── Geography & catalogue ─────────────
export const m04: MigrationSpec = {
  frozen: true,
  ts: 1796000400000,
  name: 'GeographyCatalogue',
  batch: '8.3',
  tables: [
    {
      name: 'countries', module: 'service-areas', kind: 'master', cls: 'Country',
      desc: 'ISO 3166 countries (India-first).',
      cols: [
        'iso2 char(2) uq',
        'iso3 char(3) uq',
        'name varchar(100)',
        'currency_code ccy',
        'phone_code varchar(6) null',
        'is_active boolean d=true',
      ],
      ck: [`iso2_upper: iso2 ~ '^[A-Z]{2}$'`, `iso3_upper: iso3 ~ '^[A-Z]{3}$'`],
    },
    {
      name: 'states', module: 'service-areas', kind: 'master', cls: 'State',
      desc: 'States / union territories.',
      cols: [
        'country_id uuid fk=countries',
        'name varchar(100)',
        'code varchar(10) null',
        'gst_state_code char(2) null',
        'is_active boolean d=true',
      ],
      ck: [`gst_code_numeric: gst_state_code IS NULL OR gst_state_code ~ '^[0-9]{2}$'`],
      ix: ['u:country_name: country_id, name'],
    },
    {
      name: 'cities', module: 'service-areas', kind: 'master', cls: 'City',
      desc: 'Cities in which the platform may operate.',
      cols: [
        'state_id uuid fk=states',
        'name varchar(100)',
        'location geo:Point null',
        "timezone varchar(64) d='Asia/Kolkata'",
        'is_active boolean d=true',
      ],
      ix: ['u:state_name: state_id, name', 'gist:location: location | location IS NOT NULL'],
    },
    {
      name: 'service_areas', module: 'service-areas', kind: 'master', std: 'cud',
      desc: 'Operating zones with PostGIS boundaries and operational lead/buffer settings.',
      cols: [
        'city_id uuid fk=cities',
        'code varchar(40) uq',
        'name varchar(150)',
        'boundary geo:MultiPolygon',
        "timezone varchar(64) d='Asia/Kolkata'",
        'min_lead_time_minutes int nn d=0',
        'pre_buffer_minutes int nn d=0',
        'post_buffer_minutes int nn d=0',
        'book_now_enabled boolean d=false',
        "status text in=draft|active|inactive d='draft'",
        'effective_from timestamptz d=now()',
        'effective_until timestamptz null',
      ],
      ck: [
        'effective_order: effective_until IS NULL OR effective_until > effective_from',
        `code_format: code ~ '^[A-Z0-9_]+$'`,
      ],
      ix: ['gist:boundary: boundary', 'city_status: city_id, status | deleted_at IS NULL'],
      sql: [
        `CREATE FUNCTION fn_check_service_area_overlap() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status = 'active' AND NEW.deleted_at IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('service_area_activation'));
    IF EXISTS (
      SELECT 1 FROM service_areas o
       WHERE o.id <> NEW.id AND o.status = 'active' AND o.deleted_at IS NULL
         AND o.boundary && NEW.boundary AND ST_Relate(o.boundary, NEW.boundary, 'T********')
    ) THEN
      RAISE EXCEPTION 'service area % overlaps another active service area', NEW.code USING ERRCODE = 'exclusion_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_service_areas_no_overlap BEFORE INSERT OR UPDATE OF boundary, status, deleted_at ON service_areas FOR EACH ROW EXECUTE FUNCTION fn_check_service_area_overlap()`,
      ],
    },
    {
      name: 'places', module: 'places', kind: 'master', std: 'cud',
      desc: 'Airports, railway stations, hotels, landmarks and other pick-up / drop-off locations.',
      cols: [
        'city_id uuid null fk=cities',
        'place_type text in=airport|railway_station|bus_station|hotel|landmark|address|other',
        'name varchar(200)',
        'code varchar(10) null',
        'address text null',
        'location geo:Point',
        'provider_place_id varchar(200) null',
        'is_active boolean d=true',
      ],
      ix: [
        'u:type_code: place_type, code | code IS NOT NULL AND deleted_at IS NULL',
        'u:provider_place: provider_place_id | provider_place_id IS NOT NULL AND deleted_at IS NULL',
        'gist:location: location',
        'gist:location_geog: (location::geography)',
        'city_type: city_id, place_type | deleted_at IS NULL AND is_active',
      ],
    },
    {
      name: 'service_types', module: 'catalogue', kind: 'master',
      desc: 'Travel service types (local, airport transfer, outstation, ...). Seeded reference data.',
      cols: [
        'code varchar(40) uq',
        'name varchar(100)',
        'trip_type text in=one_way|round_trip|hourly_rental|multi_day|airport_transfer',
        'billing_basis text in=distance|hourly|package|multi_day',
        'requires_return boolean d=false',
        'description text null',
        'display_order smallint nn d=0',
        "status text in=active|inactive d='active'",
      ],
      ck: [`code_format: code ~ '^[A-Z0-9_]+$'`],
      sql: [`CREATE TRIGGER trg_service_types_code_immutable BEFORE UPDATE ON service_types FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('code')`],
    },
    {
      name: 'routes', module: 'routes', kind: 'master', std: 'cud',
      desc: 'Priced/available place-to-place route legs with distance and duration.',
      cols: [
        'origin_place_id uuid fk=places',
        'destination_place_id uuid fk=places',
        'service_type_id uuid null fk=service_types',
        'distance_km numeric(9,2)',
        'estimated_duration_minutes int pos',
        'geometry geo:LineString null',
        'is_available boolean d=true',
        "status text in=draft|active|inactive d='draft'",
        'effective_from timestamptz d=now()',
        'effective_until timestamptz null',
      ],
      ck: [
        'distinct_endpoints: origin_place_id <> destination_place_id',
        'distance_positive: distance_km > 0',
        'effective_order: effective_until IS NULL OR effective_until > effective_from',
      ],
      ix: [
        `u:active_pair: origin_place_id, destination_place_id, COALESCE(service_type_id, '00000000-0000-0000-0000-000000000000'::uuid) | status = 'active' AND deleted_at IS NULL`,
        'destination: destination_place_id',
      ],
    },
    {
      name: 'route_stops', module: 'routes', kind: 'association',
      desc: 'Ordered intermediate stops on a route.',
      cols: [
        'route_id uuid fk=routes:cascade',
        'place_id uuid fk=places',
        'stop_sequence smallint pos',
        'distance_from_origin_km numeric(9,2) nn',
        'duration_from_origin_minutes int nn',
      ],
      ix: ['u:route_sequence: route_id, stop_sequence', 'u:route_place: route_id, place_id', 'place: place_id'],
    },
    {
      name: 'vehicle_categories', module: 'vehicle-categories', kind: 'master', std: 'cud',
      desc: 'Configurable vehicle categories (1-16 passengers, driver or rider excluded). Carries no pricing.',
      cols: [
        'code varchar(40) uq',
        'name varchar(100)',
        'vehicle_class text in=hatchback|sedan|suv|mpv|van|tempo_traveller|mini_bus|motorcycle|scooter|other',
        'passenger_capacity smallint',
        'min_passenger_capacity smallint null',
        'large_luggage_capacity smallint nn d=0',
        'small_luggage_capacity smallint nn d=0',
        'ac_available boolean d=true',
        'rank_order smallint nn d=0',
        'display_order smallint nn d=0',
        "status text in=draft|active|inactive d='draft'",
        "operating_eligibility text in=eligible|compliance_pending d='eligible'",
        'description text null',
        'image_file_id uuid null fk=stored_files:setnull',
      ],
      ck: [
        'capacity_range: passenger_capacity BETWEEN 1 AND 16',
        'min_capacity_range: min_passenger_capacity IS NULL OR (min_passenger_capacity >= 1 AND min_passenger_capacity <= passenger_capacity)',
        `code_format: code ~ '^[A-Z0-9_]+$'`,
      ],
      ix: ['status_order: status, display_order | deleted_at IS NULL', 'capacity: passenger_capacity'],
    },
    {
      name: 'vehicle_category_features', module: 'vehicle-categories', kind: 'association',
      desc: 'Amenities / features offered by a vehicle category.',
      cols: [
        'vehicle_category_id uuid fk=vehicle_categories:cascade',
        'feature_code varchar(60)',
        'label varchar(120)',
        'display_order smallint nn d=0',
      ],
      ix: ['u:category_feature: vehicle_category_id, feature_code'],
    },
    {
      name: 'travel_packages', module: 'packages', kind: 'master', std: 'cud',
      desc: 'Configurable travel packages (e.g. hourly rental, multi-day). No price: pricing lives in tariffs.',
      cols: [
        'code varchar(40) uq',
        'name varchar(150)',
        'service_type_id uuid fk=service_types',
        'service_area_id uuid null fk=service_areas',
        'vehicle_category_id uuid null fk=vehicle_categories',
        'included_hours smallint null',
        'included_km int null',
        'included_days smallint null',
        'description text null',
        'display_order smallint nn d=0',
        "status text in=draft|active|inactive d='draft'",
        'effective_from timestamptz d=now()',
        'effective_until timestamptz null',
      ],
      ck: [
        'effective_order: effective_until IS NULL OR effective_until > effective_from',
        'included_positive: (included_hours IS NULL OR included_hours > 0) AND (included_km IS NULL OR included_km > 0) AND (included_days IS NULL OR included_days > 0)',
      ],
      ix: ['area_category_status: service_area_id, vehicle_category_id, status | deleted_at IS NULL'],
      sql: [`CREATE TRIGGER trg_travel_packages_code_immutable BEFORE UPDATE ON travel_packages FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('code')`],
    },
    {
      name: 'package_routes', module: 'packages', kind: 'association', noId: true, std: 'c',
      desc: 'Routes included in a package.',
      cols: [
        'package_id uuid pk fk=travel_packages:cascade',
        'route_id uuid pk fk=routes',
        'display_order smallint nn d=0',
      ],
      ix: ['route: route_id'],
    },
    {
      name: 'package_inclusions', module: 'packages', kind: 'master',
      desc: 'What a package includes.',
      cols: ['package_id uuid fk=travel_packages:cascade', 'description varchar(300)', 'display_order smallint nn d=0'],
    },
    {
      name: 'package_exclusions', module: 'packages', kind: 'master',
      desc: 'What a package excludes.',
      cols: ['package_id uuid fk=travel_packages:cascade', 'description varchar(300)', 'display_order smallint nn d=0'],
    },
  ],
};

import type { MigrationSpec } from '../types';

const NIL = `'00000000-0000-0000-0000-000000000000'::uuid`;

export const m14: MigrationSpec = {
  frozen: true,
  ts: 1796001400000,
  name: 'Notifications',
  batch: '8.13',
  tables: [
    {
      name: 'notification_templates', module: 'notifications', kind: 'configuration', std: 'cu',
      desc: 'Template definitions per event and channel. Seeded definitions; content lives in versions.',
      cols: [
        'code varchar(80)',
        'event_type varchar(100)',
        'channel text in=in_app|email|push|sms|whatsapp',
        'name varchar(150)',
        "status text in=active|inactive d='active'",
      ],
      ix: ['u:code_channel: code, channel', 'event: event_type, channel'],
    },
    {
      name: 'notification_template_versions', module: 'notifications', kind: 'configuration', std: 'cu',
      desc: 'Localised, versioned template bodies. At most one published version per template and language.',
      cols: [
        'template_id uuid fk=notification_templates',
        'version_number int pos',
        "language varchar(10) d='en'",
        'subject varchar(255) null',
        'body text',
        "status text in=draft|published|retired d='draft'",
        'published_at timestamptz null',
        'provider_template_ref varchar(150) null',
        'created_by uuid null fk=users:setnull',
        'published_by uuid null fk=users:setnull',
      ],
      ck: [`published_has_timestamp: status <> 'published' OR published_at IS NOT NULL`],
      ix: [
        'u:template_language_version: template_id, language, version_number',
        "u:one_published: template_id, language | status = 'published'",
      ],
      sql: [
        `CREATE TRIGGER trg_notification_template_versions_locked BEFORE UPDATE OR DELETE ON notification_template_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'updated_at')`,
      ],
    },
    {
      name: 'notifications', module: 'notifications', kind: 'transactional', std: 'cu',
      desc: 'Notification instances per recipient and channel. dedupe_key prevents duplicate sends.',
      cols: [
        'user_id uuid fk=users',
        'event_type varchar(100)',
        'channel text in=in_app|email|push|sms|whatsapp',
        'template_version_id uuid null fk=notification_template_versions',
        'title varchar(255) null',
        'body text',
        "data jsonb d='{}'::jsonb",
        "status text in=pending|scheduled|queued|processing|sent|delivered|retry_scheduled|failed|delivery_unknown|suppressed|cancelled d='pending'",
        'scheduled_for timestamptz null',
        'sent_at timestamptz null',
        'read_at timestamptz null',
        'dedupe_key varchar(200) null uq',
        'booking_id uuid null fk=bookings',
        'trip_id uuid null fk=trips',
        'outbox_event_id uuid null fk=outbox_events:setnull',
        'managed boolean d=false',
        'classification varchar(20) null in=transactional|operational|security|safety|marketing',
        'category varchar(40) null',
        'locale varchar(10) null',
        'attempt_count int d=0 nn',
        'manual_retry_count int d=0 nn',
        'next_attempt_at timestamptz null',
        'locked_until timestamptz null',
        'last_error_code varchar(100) null',
        'suppressed_reason varchar(100) null',
      ],
      ck: [
        `read_in_app_only: read_at IS NULL OR channel = 'in_app'`,
        `retry_has_next: status <> 'retry_scheduled' OR next_attempt_at IS NOT NULL`,
        `managed_has_classification: NOT managed OR (classification IS NOT NULL AND category IS NOT NULL AND dedupe_key IS NOT NULL)`,
      ],
      ix: [
        'inbox_category: user_id, category, created_at DESC, id DESC | channel = \'in_app\'',
        "delivery_due: channel, next_attempt_at NULLS FIRST, created_at | managed AND channel <> 'in_app' AND status IN ('pending','queued','retry_scheduled')",
        "processing_lease: locked_until | managed AND status = 'processing'",
        "attention: updated_at DESC | managed AND status IN ('failed','delivery_unknown')",
        'inbox: user_id, created_at DESC | channel = \'in_app\'',
        'unread: user_id | channel = \'in_app\' AND read_at IS NULL',
        "dispatchable: scheduled_for, created_at | status IN ('pending','scheduled')",
        'booking: booking_id | booking_id IS NOT NULL',
        'outbox: outbox_event_id | outbox_event_id IS NOT NULL',
      ],
      sql: [
        `CREATE FUNCTION fn_check_notification_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
        DECLARE ok boolean;
        BEGIN
          IF NOT OLD.managed THEN RETURN NEW; END IF; -- authentication e-mail rows keep their Phase 9 behaviour
          IF NEW.managed IS DISTINCT FROM OLD.managed OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.channel IS DISTINCT FROM OLD.channel
             OR NEW.dedupe_key IS DISTINCT FROM OLD.dedupe_key OR NEW.title IS DISTINCT FROM OLD.title OR NEW.body IS DISTINCT FROM OLD.body
             OR NEW.data IS DISTINCT FROM OLD.data OR NEW.event_type IS DISTINCT FROM OLD.event_type OR NEW.template_version_id IS DISTINCT FROM OLD.template_version_id
             OR NEW.classification IS DISTINCT FROM OLD.classification OR NEW.outbox_event_id IS DISTINCT FROM OLD.outbox_event_id THEN
            RAISE EXCEPTION 'a rendered notification is immutable (only delivery state and read state change)' USING ERRCODE = 'integrity_constraint_violation';
          END IF;
          IF NEW.read_at IS DISTINCT FROM OLD.read_at AND OLD.read_at IS NOT NULL THEN
            RAISE EXCEPTION 'read_at is set once' USING ERRCODE = 'integrity_constraint_violation';
          END IF;
          IF NEW.status = OLD.status THEN RETURN NEW; END IF;
          ok := CASE OLD.status
            WHEN 'pending'          THEN NEW.status IN ('queued','processing','suppressed','cancelled','failed','delivered')
            WHEN 'scheduled'        THEN NEW.status IN ('pending','cancelled')
            WHEN 'queued'           THEN NEW.status IN ('pending','processing','suppressed','cancelled')
            WHEN 'processing'       THEN NEW.status IN ('sent','delivered','retry_scheduled','failed','delivery_unknown','suppressed','cancelled')
            WHEN 'retry_scheduled'  THEN NEW.status IN ('pending','queued','processing','suppressed','cancelled')
            WHEN 'sent'             THEN NEW.status IN ('delivered','failed')
            WHEN 'failed'           THEN NEW.status IN ('pending')
            WHEN 'delivery_unknown' THEN NEW.status IN ('pending','delivered','failed')
            ELSE false END;
          IF NOT ok THEN
            RAISE EXCEPTION 'notification status transition % -> % is not permitted', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
          END IF;
          RETURN NEW;
        END $$`,
        `CREATE TRIGGER trg_notifications_transition BEFORE UPDATE ON notifications FOR EACH ROW EXECUTE FUNCTION fn_check_notification_transition()`,
      ],
    },
    {
      name: 'notification_delivery_attempts', module: 'notifications', kind: 'transactional', std: 'cu',
      desc: 'Per-attempt delivery results and provider references (safe retries).',
      cols: [
        'notification_id uuid fk=notifications',
        'attempt_number int pos',
        'provider varchar(40)',
        'provider_reference varchar(150) null',
        'status text in=queued|accepted|sent|delivered|failed|bounced|unknown',
        'error_code varchar(100) null',
        'error_message text null',
        'attempted_at timestamptz d=now()',
        'completed_at timestamptz null',
      ],
      ix: [
        'u:notification_attempt: notification_id, attempt_number',
        "failed: attempted_at | status = 'failed'",
        'u:provider_reference: provider, provider_reference | provider_reference IS NOT NULL',
      ],
    },
    {
      name: 'notification_preferences', module: 'notifications', kind: 'configuration', std: 'cu',
      desc: 'Per-user channel preferences by event category.',
      cols: [
        'user_id uuid fk=users:cascade',
        'event_category varchar(60)',
        'channel text in=in_app|email|push|sms|whatsapp',
        'is_enabled boolean d=true',
      ],
      ix: ['u:user_category_channel: user_id, event_category, channel'],
    },
    {
      name: 'device_tokens', module: 'notifications', kind: 'master', std: 'cu',
      desc: 'Registered push device tokens; revoked rather than deleted.',
      cols: [
        'user_id uuid fk=users',
        'platform text in=android|ios|web',
        'token text null sec',
        'token_encrypted text null sec',
        'token_last4 varchar(4) null',
        'token_hash char(64) null',
        "provider varchar(20) in=fcm|apns|webpush d='fcm'",
        'auth_session_id uuid null fk=user_sessions:setnull',
        'device_id varchar(200) null',
        'app_version varchar(40) null',
        'last_seen_at timestamptz d=now()',
        'revoked_at timestamptz null',
        'revoked_reason varchar(100) null',
      ],
      ck: [
        'revocation_pair: (revoked_at IS NULL) = (revoked_reason IS NULL)',
        'protected: token IS NOT NULL OR (token_encrypted IS NOT NULL AND token_hash IS NOT NULL)',
        'no_plaintext_for_new: token IS NULL OR revoked_at IS NOT NULL',
      ],
      ix: [
        'u:hash_active: token_hash | revoked_at IS NULL AND token_hash IS NOT NULL',
        'user_active: user_id | revoked_at IS NULL',
        'auth_session: auth_session_id | auth_session_id IS NOT NULL AND revoked_at IS NULL',
        'u:user_device_active: user_id, device_id | revoked_at IS NULL AND device_id IS NOT NULL',
      ],
    },
    {
      name: 'notification_event_ledger', module: 'notifications', kind: 'transactional', std: 'cu', noId: true,
      desc: 'One row per outbox event handled by the notification orchestrator (idempotent processing marker, retry state for poison events).',
      cols: [
        'outbox_event_id uuid pk fk=outbox_events:cascade',
        'event_type varchar(150)',
        'outcome text in=processed|skipped|retry|failed',
        'notifications_created int d=0 nn',
        'attempts int d=0 nn',
        'next_attempt_at timestamptz null',
        'last_error_code varchar(100) null',
        'processed_at timestamptz null',
      ],
      ck: [`retry_has_next: outcome <> 'retry' OR next_attempt_at IS NOT NULL`],
      ix: ['retry: next_attempt_at | outcome = \'retry\'', 'failed: updated_at DESC | outcome = \'failed\''],
    },
    {
      name: 'notification_orchestrator_state', module: 'notifications', kind: 'configuration', std: 'cu', noId: true,
      desc: 'Single-row activation boundary and scan window of the notification orchestrator (no historical replay).',
      cols: ['id smallint pk d=1', 'activated_at timestamptz', 'scan_from timestamptz'],
      ck: ['singleton: id = 1', 'scan_from: scan_from >= activated_at'],
    },
    {
      name: 'notification_events', module: 'notifications', kind: 'event', std: '', appendOnly: true,
      desc: 'Append-only lifecycle events of a notification (queued, delivered, opened ...).',
      cols: [
        'notification_id uuid fk=notifications',
        'event_type text in=created|queued|sent|delivered|opened|clicked|failed|read|bounced',
        'occurred_at timestamptz d=now()',
        "metadata jsonb d='{}'::jsonb",
      ],
      ix: ['notification_time: notification_id, occurred_at'],
    },
  ],
};

export const m15: MigrationSpec = {
  frozen: true,
  ts: 1796001500000,
  name: 'AdministrationAuditCms',
  batch: '8.14',
  tables: [
    {
      name: 'audit_logs', module: 'audit', kind: 'audit', std: '', appendOnly: true,
      desc: 'Append-only administrative/sensitive-action audit trail. Top-level secret keys are rejected by CHECK. entity_id is deliberately not a FK (audited rows may be anywhere).',
      cols: [
        'actor_user_id uuid null fk=users',
        'actor_roles text[] d=\'{}\'::text[]',
        'action varchar(100)',
        'entity_type varchar(100)',
        'entity_id varchar(100) null',
        'correlation_id varchar(100) null',
        'before_values jsonb null',
        'after_values jsonb null',
        'reason text null',
        'ip_address inet null',
        'user_agent text null',
        'request_method varchar(10) null',
        'request_path varchar(500) null',
        'occurred_at timestamptz d=now()',
      ],
      ck: [
        `no_secrets_before: before_values IS NULL OR NOT (before_values ?| ARRAY['password','password_hash','token','refresh_token','access_token','secret','totp_secret','otp','api_key','card_number','cvv'])`,
        `no_secrets_after: after_values IS NULL OR NOT (after_values ?| ARRAY['password','password_hash','token','refresh_token','access_token','secret','totp_secret','otp','api_key','card_number','cvv'])`,
      ],
      ix: [
        'entity_time: entity_type, entity_id, occurred_at DESC',
        'actor_time: actor_user_id, occurred_at DESC | actor_user_id IS NOT NULL',
        'time: occurred_at',
        'correlation: correlation_id | correlation_id IS NOT NULL',
      ],
    },
    {
      name: 'system_settings', module: 'settings', kind: 'configuration', std: 'cu',
      desc: 'Typed configuration keys and feature flags. Application secrets are rejected by CHECK.',
      cols: [
        'setting_key varchar(120)',
        'scope text in=global|service_area',
        'service_area_id uuid null fk=service_areas',
        'value_type text in=string|integer|boolean|decimal|json',
        'is_feature_flag boolean d=false',
        'description text null',
      ],
      ck: [
        `scope_matches_area: (scope = 'global' AND service_area_id IS NULL) OR (scope = 'service_area' AND service_area_id IS NOT NULL)`,
        `no_secret_names: setting_key !~* '(secret|password|token|api_?key|private_key)'`,
        `key_format: setting_key ~ '^[a-z0-9_.]+$'`,
      ],
      ix: [`u:key_scope: setting_key, COALESCE(service_area_id, ${NIL})`],
    },
    {
      name: 'setting_versions', module: 'settings', kind: 'historical', std: 'c', appendOnly: true,
      desc: 'Append-only effective-dated values of a setting. Non-overlapping validity per setting.',
      cols: [
        'setting_id uuid fk=system_settings',
        'version_number int pos',
        'value jsonb',
        'effective_from timestamptz d=now()',
        'effective_until timestamptz null',
        "validity tstzrange gen=tstzrange(effective_from,effective_until,'[)')",
        'changed_by uuid null fk=users',
        'reason text null',
      ],
      ck: ['effective_order: effective_until IS NULL OR effective_until > effective_from'],
      ix: ['u:setting_version: setting_id, version_number'],
      ex: ['no_overlap: USING gist (setting_id WITH =, validity WITH &&)'],
    },
    {
      name: 'cms_pages', module: 'cms', kind: 'master', std: 'cud',
      desc: 'CMS page shells (slug + type). Content lives in versions.',
      cols: [
        'slug varchar(150)',
        'page_type text in=static|faq|policy|landing|service|fleet',
        "status text in=draft|published|archived d='draft'",
      ],
      ck: [`slug_format: slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`],
      ix: ['u:slug_live: slug | deleted_at IS NULL'],
    },
    {
      name: 'cms_page_versions', module: 'cms', kind: 'historical', std: 'cu',
      desc: 'Versioned page content. Policy pages may reference a legal document instead of duplicating text.',
      cols: [
        'page_id uuid fk=cms_pages',
        'version_number int pos',
        "language varchar(10) d='en'",
        'title varchar(200)',
        'body text null',
        'legal_document_id uuid null fk=legal_documents',
        "status text in=draft|published|retired d='draft'",
        "seo jsonb d='{}'::jsonb",
        'created_by uuid null fk=users:setnull',
        'published_by uuid null fk=users:setnull',
        'published_at timestamptz null',
      ],
      ck: [
        'content_present: body IS NOT NULL OR legal_document_id IS NOT NULL',
        `published_has_timestamp: status <> 'published' OR published_at IS NOT NULL`,
      ],
      ix: [
        'u:page_language_version: page_id, language, version_number',
        "u:one_published: page_id, language | status = 'published'",
      ],
      sql: [
        `CREATE TRIGGER trg_cms_page_versions_locked BEFORE UPDATE OR DELETE ON cms_page_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'updated_at')`,
      ],
    },
    {
      name: 'enquiries', module: 'enquiries', kind: 'transactional', std: 'cu',
      desc: 'Public travel enquiries captured from website/app/phone.',
      cols: [
        "enquiry_number varchar(20) uq d=fn_generate_reference('EQ',8)",
        'full_name varchar(150)',
        'email citext null',
        'phone phone null',
        'service_type_id uuid null fk=service_types',
        'pickup_text varchar(300) null',
        'drop_text varchar(300) null',
        'travel_date date null',
        'passenger_count smallint null',
        'message text null',
        "source text in=website|app|phone|walk_in d='website'",
        "status text in=new|contacted|quoted|converted|closed|spam d='new'",
        'assigned_to uuid null fk=users:setnull',
        'converted_booking_id uuid null fk=bookings',
        'ip_address inet null',
      ],
      ck: [
        'contact_present: email IS NOT NULL OR phone IS NOT NULL',
        'passengers_positive: passenger_count IS NULL OR passenger_count > 0',
        `converted_has_booking: status <> 'converted' OR converted_booking_id IS NOT NULL`,
      ],
      ix: ["queue: status, created_at | status IN ('new','contacted','quoted')", 'assignee: assigned_to | assigned_to IS NOT NULL'],
    },
    {
      name: 'enquiry_status_history', module: 'enquiries', kind: 'historical', std: '', appendOnly: true,
      desc: 'Append-only follow-up and status history of an enquiry.',
      cols: [
        'enquiry_id uuid fk=enquiries',
        'from_status text null',
        'to_status text',
        'note text null',
        'follow_up_at timestamptz null',
        'changed_by uuid null fk=users',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['enquiry_time: enquiry_id, occurred_at', "follow_up: follow_up_at | follow_up_at IS NOT NULL"],
    },
    {
      name: 'administrative_notes', module: 'admin', kind: 'historical', std: 'c', appendOnly: true,
      desc: 'Staff-only notes attached to exactly one explicit subject (no polymorphic references).',
      cols: [
        'author_user_id uuid fk=users',
        'booking_id uuid null fk=bookings',
        'customer_id uuid null fk=customer_profiles',
        'driver_id uuid null fk=driver_profiles',
        'vehicle_id uuid null fk=vehicles',
        'fleet_partner_id uuid null fk=fleet_partners',
        'support_ticket_id uuid null fk=support_tickets',
        'note text',
      ],
      ck: ['one_subject: num_nonnulls(booking_id, customer_id, driver_id, vehicle_id, fleet_partner_id, support_ticket_id) = 1'],
      ix: [
        'booking: booking_id | booking_id IS NOT NULL',
        'customer: customer_id | customer_id IS NOT NULL',
        'driver: driver_id | driver_id IS NOT NULL',
        'vehicle: vehicle_id | vehicle_id IS NOT NULL',
        'partner: fleet_partner_id | fleet_partner_id IS NOT NULL',
        'ticket: support_ticket_id | support_ticket_id IS NOT NULL',
      ],
    },
  ],
};

const CROSS_DOMAIN_FUNCTIONS: string[] = [
  // ── Quote / booking fare lines must sum to header totals at commit ──
  // args: components table, fk column
  `CREATE FUNCTION fn_check_fare_totals() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_charges bigint; v_discounts bigint; v_tax bigint;
BEGIN
  EXECUTE format(
    'SELECT COALESCE(SUM(amount_minor) FILTER (WHERE line_kind = ''charge'' AND counts_toward_total), 0),
            COALESCE(-SUM(amount_minor) FILTER (WHERE line_kind = ''discount'' AND counts_toward_total), 0),
            COALESCE(SUM(amount_minor) FILTER (WHERE line_kind = ''tax'' AND counts_toward_total), 0)
       FROM %I WHERE %I = $1', TG_ARGV[0], TG_ARGV[1])
    INTO v_charges, v_discounts, v_tax USING NEW.id;
  IF v_charges <> NEW.subtotal_minor OR v_discounts <> NEW.discount_minor OR v_tax <> NEW.tax_minor THEN
    RAISE EXCEPTION '% % fare lines (charges %, discounts %, tax %) do not match header totals (%, %, %)',
      TG_TABLE_NAME, NEW.id, v_charges, v_discounts, v_tax, NEW.subtotal_minor, NEW.discount_minor, NEW.tax_minor
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$`,
  `CREATE CONSTRAINT TRIGGER trg_quotes_fare_totals AFTER INSERT ON quotes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_fare_totals('quote_fare_components', 'quote_id')`,
  `CREATE CONSTRAINT TRIGGER trg_bookings_fare_totals AFTER INSERT ON bookings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_fare_totals('booking_fare_components', 'booking_id')`,

  // ── Capacity guard for quotes and bookings (AC-02) ──
  `CREATE FUNCTION fn_check_category_capacity() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_capacity smallint;
BEGIN
  SELECT passenger_capacity INTO v_capacity FROM vehicle_categories WHERE id = NEW.vehicle_category_id;
  IF NEW.passenger_count > v_capacity THEN
    RAISE EXCEPTION 'passenger_count % exceeds category capacity %', NEW.passenger_count, v_capacity
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE TRIGGER trg_quotes_capacity BEFORE INSERT ON quotes FOR EACH ROW EXECUTE FUNCTION fn_check_category_capacity()`,
  `CREATE TRIGGER trg_bookings_capacity BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION fn_check_category_capacity()`,

  // ── A booking must be the faithful, unexpired conversion of its quote ──
  `CREATE FUNCTION fn_check_booking_matches_quote() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  q quotes%ROWTYPE;
  v_customer_user uuid;
BEGIN
  SELECT * INTO q FROM quotes WHERE id = NEW.quote_id FOR UPDATE;
  SELECT user_id INTO v_customer_user FROM customer_profiles WHERE id = NEW.customer_id;
  IF q.user_id <> v_customer_user THEN
    RAISE EXCEPTION 'quote % does not belong to customer %', q.id, NEW.customer_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF q.status NOT IN ('active', 'accepted') OR q.expires_at <= now() THEN
    RAISE EXCEPTION 'quote % is expired or no longer active', q.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (q.currency, q.subtotal_minor, q.discount_minor, q.tax_minor, q.total_minor, q.amount_due_now_minor,
      q.tariff_version_id, q.cancellation_policy_version_id, q.vehicle_category_id, q.service_area_id, q.passenger_count)
     IS DISTINCT FROM
     (NEW.currency, NEW.subtotal_minor, NEW.discount_minor, NEW.tax_minor, NEW.total_minor, NEW.amount_due_now_minor,
      NEW.tariff_version_id, NEW.cancellation_policy_version_id, NEW.vehicle_category_id, NEW.service_area_id, NEW.passenger_count) THEN
    RAISE EXCEPTION 'booking snapshot differs from quote %', q.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE TRIGGER trg_bookings_match_quote BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION fn_check_booking_matches_quote()`,

  // ── Payment allocation: captured, inbound, currency-consistent, never above transaction amount ──
  `CREATE FUNCTION fn_check_payment_allocation() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t payment_transactions%ROWTYPE;
  v_order_booking uuid;
  v_booking_currency char(3);
  v_booking_total bigint;
  v_other bigint;
BEGIN
  SELECT * INTO t FROM payment_transactions WHERE id = NEW.payment_transaction_id FOR UPDATE;
  IF t.direction <> 'inbound' OR t.transaction_type <> 'capture' OR t.status <> 'succeeded' THEN
    RAISE EXCEPTION 'only succeeded inbound captures can be allocated (transaction %)', t.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.amount_minor > t.amount_minor THEN
    RAISE EXCEPTION 'allocation % exceeds transaction amount %', NEW.amount_minor, t.amount_minor USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT booking_id INTO v_order_booking FROM payment_orders WHERE id = t.payment_order_id;
  IF v_order_booking IS DISTINCT FROM NEW.booking_id THEN
    RAISE EXCEPTION 'allocation booking % differs from the booking of the payment order', NEW.booking_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT currency, total_minor INTO v_booking_currency, v_booking_total FROM bookings WHERE id = NEW.booking_id FOR UPDATE;
  IF v_booking_currency <> t.currency THEN
    RAISE EXCEPTION 'currency mismatch: booking % vs transaction %', v_booking_currency, t.currency USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.allocation_type IN ('advance', 'balance', 'full') THEN
    SELECT COALESCE(SUM(amount_minor), 0) INTO v_other FROM payment_allocations WHERE booking_id = NEW.booking_id AND allocation_type IN ('advance', 'balance', 'full') AND id <> NEW.id;
    IF v_other + NEW.amount_minor > v_booking_total THEN
      RAISE EXCEPTION 'allocations % would exceed the booking total %', v_other + NEW.amount_minor, v_booking_total USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE TRIGGER trg_payment_allocations_check BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION fn_check_payment_allocation()`,

  // ── Refunds: lock the source capture, forbid over-refunding ──
  `CREATE FUNCTION fn_check_refund_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t payment_transactions%ROWTYPE;
  v_other bigint;
  v_order_booking uuid;
BEGIN
  IF NEW.status IN ('rejected', 'failed') THEN
    RETURN NEW;
  END IF;
  SELECT * INTO t FROM payment_transactions WHERE id = NEW.payment_transaction_id FOR UPDATE;
  IF t.direction <> 'inbound' OR t.transaction_type <> 'capture' OR t.status <> 'succeeded' THEN
    RAISE EXCEPTION 'refund source % is not a succeeded capture', t.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.currency <> t.currency THEN
    RAISE EXCEPTION 'refund currency % differs from captured currency %', NEW.currency, t.currency USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT booking_id INTO v_order_booking FROM payment_orders WHERE id = t.payment_order_id;
  IF v_order_booking IS DISTINCT FROM NEW.booking_id THEN
    RAISE EXCEPTION 'refund booking % differs from the booking of the payment', NEW.booking_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT COALESCE(SUM(amount_minor), 0) INTO v_other FROM refunds
   WHERE payment_transaction_id = NEW.payment_transaction_id AND status NOT IN ('rejected', 'failed') AND id <> NEW.id;
  IF v_other + NEW.amount_minor > t.amount_minor THEN
    RAISE EXCEPTION 'refund total % would exceed captured amount %', v_other + NEW.amount_minor, t.amount_minor USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE TRIGGER trg_refunds_limit BEFORE INSERT OR UPDATE OF amount_minor, status ON refunds FOR EACH ROW EXECUTE FUNCTION fn_check_refund_limit()`,

  `CREATE FUNCTION fn_check_refund_transaction_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r refunds%ROWTYPE;
  v_other bigint;
BEGIN
  IF NEW.status = 'failed' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO r FROM refunds WHERE id = NEW.refund_id FOR UPDATE;
  SELECT COALESCE(SUM(amount_minor), 0) INTO v_other FROM refund_transactions
   WHERE refund_id = NEW.refund_id AND status <> 'failed' AND id <> NEW.id;
  IF v_other + NEW.amount_minor > r.amount_minor THEN
    RAISE EXCEPTION 'refund executions total % exceed refund amount %', v_other + NEW.amount_minor, r.amount_minor
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE TRIGGER trg_refund_transactions_limit BEFORE INSERT OR UPDATE OF amount_minor, status ON refund_transactions FOR EACH ROW EXECUTE FUNCTION fn_check_refund_transaction_limit()`,

  // ── Ledger journals must balance at commit ──
  `CREATE FUNCTION fn_check_journal_balance() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_currency char(3);
  v_balance bigint;
BEGIN
  SELECT currency, SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END)
    INTO v_currency, v_balance
    FROM financial_ledger_entries
   WHERE journal_id = NEW.journal_id
   GROUP BY currency
  HAVING SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END) <> 0
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'ledger journal % is unbalanced by % %', NEW.journal_id, v_balance, v_currency
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$`,
  `CREATE CONSTRAINT TRIGGER trg_ledger_journal_balance AFTER INSERT ON financial_ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_journal_balance()`,

  // ── Reviews: only completed bookings; only the customer or the assigned driver ──
  `CREATE FUNCTION fn_check_review_eligibility() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_status text;
  v_customer_user uuid;
BEGIN
  SELECT b.booking_status, cp.user_id INTO v_status, v_customer_user
    FROM bookings b JOIN customer_profiles cp ON cp.id = b.customer_id WHERE b.id = NEW.booking_id;
  IF v_status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'reviews require a completed booking (status %)', v_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.reviewer_user_id = v_customer_user THEN
    IF NEW.review_target = 'customer' THEN
      RAISE EXCEPTION 'a customer cannot review themselves' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.review_target = 'customer' AND EXISTS (
       SELECT 1 FROM booking_assignments a JOIN driver_profiles d ON d.id = a.driver_id
        WHERE a.booking_id = NEW.booking_id AND a.status IN ('accepted', 'completed') AND d.user_id = NEW.reviewer_user_id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'reviewer % is not eligible to review booking %', NEW.reviewer_user_id, NEW.booking_id
    USING ERRCODE = 'integrity_constraint_violation';
END
$$`,
  `CREATE TRIGGER trg_reviews_eligibility BEFORE INSERT ON reviews FOR EACH ROW EXECUTE FUNCTION fn_check_review_eligibility()`,

  // ── Assignments: eligible driver, active vehicle, valid required documents ──
  `CREATE FUNCTION fn_check_assignment_eligibility() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_trip_end date := (NEW.ends_at AT TIME ZONE 'Asia/Kolkata')::date;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_cat uuid;
  v_cat_status text;
  v_partner uuid;
  v_found boolean;
  v_driver_partner uuid;
  v_booking_status text;
  v_b text[];
  v_gaps text[];
BEGIN
  IF NEW.status NOT IN ('offered', 'accepted') THEN
    RETURN NEW;
  END IF;
  -- an existing live commitment that is merely re-saved is not a new assignment
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status AND OLD.driver_id = NEW.driver_id AND OLD.vehicle_id = NEW.vehicle_id THEN
    RETURN NEW;
  END IF;
  -- LOCK ORDER (same as the application): category -> partner -> vehicle -> vehicle documents -> driver -> driver documents -> booking
  SELECT vehicle_category_id, fleet_partner_id, true INTO v_cat, v_partner, v_found FROM vehicles WHERE id = NEW.vehicle_id;
  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'vehicle % is not active (status %)', NEW.vehicle_id, NULL USING ERRCODE = 'integrity_constraint_violation';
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
  SELECT fleet_partner_id INTO v_driver_partner FROM driver_profiles WHERE id = NEW.driver_id FOR SHARE;
  PERFORM 1 FROM driver_documents WHERE driver_id = NEW.driver_id AND status = 'approved' FOR SHARE;
  SELECT booking_status INTO v_booking_status FROM bookings WHERE id = NEW.booking_id FOR SHARE;
  -- checks (statements below see every concurrent decision that committed while the locks above were awaited)
  v_b := fn_assignment_pair_blockers(NEW.driver_id, NEW.vehicle_id, v_trip_end, v_today);
  IF v_b && ARRAY['DRIVER_NOT_FOUND', 'ACCOUNT_NOT_ACTIVE', 'DRIVER_NOT_APPROVED', 'LICENCE_MISSING', 'LICENCE_EXPIRED'] THEN
    RAISE EXCEPTION 'driver % is not operationally eligible: %', NEW.driver_id, array_to_string(v_b, ',') USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF 'VEHICLE_NOT_ACTIVE' = ANY (v_b) OR 'VEHICLE_NOT_FOUND' = ANY (v_b) THEN
    RAISE EXCEPTION 'vehicle % is not active (status %)', NEW.vehicle_id, (SELECT status FROM vehicles WHERE id = NEW.vehicle_id) USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF 'PARTNER_NOT_OPERATIONAL' = ANY (v_b) THEN
    RAISE EXCEPTION 'assignment involves a partner that is not operationally eligible (vehicle %, driver %)', NEW.vehicle_id, NEW.driver_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF 'CATEGORY_COMPLIANCE_PENDING' = ANY (v_b) THEN
    RAISE EXCEPTION 'vehicle % category is not commercially eligible', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF 'SEATING_OUT_OF_CATEGORY_RANGE' = ANY (v_b) THEN
    RAISE EXCEPTION 'vehicle % seating capacity is outside its category range', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF 'DOCUMENTS_NONCOMPLIANT' = ANY (v_b) THEN
    v_gaps := fn_vehicle_blocking_gaps(NEW.vehicle_id, v_trip_end, v_today);
    IF cardinality(v_gaps) > 0 THEN
      RAISE EXCEPTION 'vehicle % lacks a valid approved document: %', NEW.vehicle_id, v_gaps[1] USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    v_gaps := fn_driver_blocking_gaps(NEW.driver_id, v_trip_end);
    RAISE EXCEPTION 'driver % lacks a valid approved document: %', NEW.driver_id, COALESCE(v_gaps[1], 'UNKNOWN') USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF 'PARTNER_MISMATCH' = ANY (v_b) THEN
    RAISE EXCEPTION 'driver % and vehicle % do not belong to the same fleet partner', NEW.driver_id, NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF 'LICENCE_CLASS_INCOMPATIBLE' = ANY (v_b) THEN
    RAISE EXCEPTION 'driver % has no approved licence-class rule for vehicle %', NEW.driver_id, NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- D-41 catalogue visibility is not operational eligibility: a draft category is never an unrestricted assignment candidate; an
  -- inactive one may still serve an EXISTING confirmed booking (its category was withdrawn from sale after confirmation)
  IF v_cat_status = 'draft' OR (v_cat_status = 'inactive' AND v_booking_status IS DISTINCT FROM 'confirmed') THEN
    RAISE EXCEPTION 'vehicle % category is not available for new assignments', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF v_booking_status IN ('cancelled', 'expired', 'completed', 'no_show') THEN
    RAISE EXCEPTION 'booking % is closed and cannot receive a new assignment', NEW.booking_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- availability (11.20): an ACTIVE operator block, leave, temporary unavailability or maintenance window on the driver or the vehicle refuses a
  -- new assignment that overlaps it. (hold / booked / buffer belong to the booking flow and are not read here.) The block linked to this very
  -- assignment, if any, is not a conflict.
  IF EXISTS (SELECT 1 FROM availability_blocks ab
              WHERE ab.status = 'active' AND ab.kind IN ('maintenance', 'operator_block', 'leave', 'temporary_unavailability')
                AND (ab.vehicle_id = NEW.vehicle_id OR ab.driver_id = NEW.driver_id)
                AND ab.period && tstzrange(NEW.starts_at, NEW.ends_at, '[)')
                AND ab.id IS DISTINCT FROM NEW.driver_block_id AND ab.id IS DISTINCT FROM NEW.vehicle_block_id) THEN
    RAISE EXCEPTION 'driver % or vehicle % is unavailable during this period (availability block)', NEW.driver_id, NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE TRIGGER trg_booking_assignments_eligibility BEFORE INSERT OR UPDATE OF status, driver_id, vehicle_id ON booking_assignments FOR EACH ROW EXECUTE FUNCTION fn_check_assignment_eligibility()`,

  // ── RBAC: role scope and account-type guard (staff privileges can never reach public accounts) ──
  `CREATE FUNCTION fn_check_user_role_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r roles%ROWTYPE;
  v_account_type text;
BEGIN
  SELECT * INTO r FROM roles WHERE id = NEW.role_id;
  SELECT account_type INTO v_account_type FROM users WHERE id = NEW.user_id;
  IF r.account_type IS DISTINCT FROM v_account_type THEN
    RAISE EXCEPTION 'role % cannot be granted to account type %', r.code, v_account_type USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (r.scope = 'partner') <> (NEW.partner_id IS NOT NULL) THEN
    RAISE EXCEPTION 'role % requires partner_id exactly when its scope is partner', r.code USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF r.scope = 'partner' AND NEW.revoked_at IS NULL AND NOT EXISTS (
       SELECT 1 FROM fleet_partner_users m WHERE m.partner_id = NEW.partner_id AND m.user_id = NEW.user_id AND m.is_active) THEN
    RAISE EXCEPTION 'partner-scoped role % requires an active partner membership', r.code USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE TRIGGER trg_user_roles_check BEFORE INSERT OR UPDATE OF user_id, role_id, partner_id ON user_roles FOR EACH ROW EXECUTE FUNCTION fn_check_user_role_assignment()`,

  // ── Identity readiness (Phase 9): contact verification, identity/claim consistency, recovery channel, partner membership ──
  `CREATE FUNCTION fn_check_contact_verification() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.email_verified_at IS NOT NULL AND NEW.email IS DISTINCT FROM OLD.email
     AND NEW.email_verified_at IS NOT DISTINCT FROM OLD.email_verified_at THEN
    RAISE EXCEPTION 'a verified email cannot change without clearing email_verified_at' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.mobile_verified_at IS NOT NULL AND NEW.mobile_e164 IS DISTINCT FROM OLD.mobile_e164
     AND NEW.mobile_verified_at IS NOT DISTINCT FROM OLD.mobile_verified_at THEN
    RAISE EXCEPTION 'a verified mobile cannot change without clearing mobile_verified_at' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_check_auth_identity() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  u users%ROWTYPE;
BEGIN
  IF NEW.status = 'revoked' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO u FROM users WHERE id = NEW.user_id;
  IF NEW.provider = 'google' AND u.account_type NOT IN ('customer', 'driver') THEN
    RAISE EXCEPTION 'google sign-in is not available for % accounts', u.account_type USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.provider = 'email_password' AND lower(u.email::text) IS DISTINCT FROM NEW.provider_subject THEN
    RAISE EXCEPTION 'email_password identity subject must equal the account email' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.provider = 'mobile_password' AND u.mobile_e164 IS DISTINCT FROM NEW.provider_subject THEN
    RAISE EXCEPTION 'mobile_password identity subject must equal the account mobile number' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_check_credential_token() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  u users%ROWTYPE;
BEGIN
  SELECT * INTO u FROM users WHERE id = NEW.user_id;
  IF TG_TABLE_NAME = 'password_reset_tokens' THEN
    IF u.email IS NULL OR u.email_verified_at IS NULL THEN
      RAISE EXCEPTION 'password recovery requires a verified email address' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF u.email IS DISTINCT FROM NEW.email THEN
    RAISE EXCEPTION 'verification token email does not match the account email' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_check_partner_membership() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_type text;
  v_ending boolean := false;
BEGIN
  IF TG_OP <> 'DELETE' THEN
    SELECT account_type INTO v_type FROM users WHERE id = NEW.user_id;
    IF v_type IS DISTINCT FROM 'fleet_partner' THEN
      RAISE EXCEPTION 'partner membership requires a fleet_partner account (found %)', v_type USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    v_ending := true;
  ELSIF TG_OP = 'UPDATE' THEN
    v_ending := OLD.is_active AND NOT NEW.is_active;
  END IF;
  IF v_ending THEN
    IF EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                WHERE ur.user_id = OLD.user_id AND ur.partner_id = OLD.partner_id AND ur.revoked_at IS NULL AND r.scope = 'partner') THEN
      RAISE EXCEPTION 'revoke partner-scoped roles before ending the partner membership' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE TRIGGER trg_users_contact_verification BEFORE UPDATE OF email, mobile_e164, email_verified_at, mobile_verified_at ON users FOR EACH ROW EXECUTE FUNCTION fn_check_contact_verification()`,
  `CREATE TRIGGER trg_auth_identities_check BEFORE INSERT OR UPDATE OF status, user_id, provider, provider_subject ON auth_identities FOR EACH ROW EXECUTE FUNCTION fn_check_auth_identity()`,
  `CREATE TRIGGER trg_auth_identities_immutable BEFORE UPDATE ON auth_identities FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('user_id', 'provider', 'provider_subject')`,
  `CREATE TRIGGER trg_email_verification_tokens_check BEFORE INSERT ON email_verification_tokens FOR EACH ROW EXECUTE FUNCTION fn_check_credential_token()`,
  `CREATE TRIGGER trg_password_reset_tokens_check BEFORE INSERT ON password_reset_tokens FOR EACH ROW EXECUTE FUNCTION fn_check_credential_token()`,
  `CREATE TRIGGER trg_fleet_partner_users_check BEFORE INSERT OR UPDATE OR DELETE ON fleet_partner_users FOR EACH ROW EXECUTE FUNCTION fn_check_partner_membership()`,

  // ── Gap-free invoice / credit-note numbering (row-locked counter) ──
  `CREATE FUNCTION fn_next_invoice_number(p_series text, p_financial_year text)
RETURNS TABLE (sequence_id uuid, sequence_value bigint, formatted_number text) LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY
  UPDATE invoice_sequences s SET next_value = s.next_value + 1
   WHERE s.series_code = p_series AND s.financial_year = p_financial_year
  RETURNING s.id, s.next_value - 1, s.prefix || '/' || s.financial_year || '/' || lpad((s.next_value - 1)::text, 6, '0');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice sequence % / % is not configured', p_series, p_financial_year USING ERRCODE = 'SB005';
  END IF;
END
$$`,
];

const CROSS_DOMAIN_DOWN: string[] = [
  'DROP FUNCTION IF EXISTS fn_check_partner_membership() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_credential_token() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_auth_identity() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_contact_verification() CASCADE',
  'DROP FUNCTION IF EXISTS fn_next_invoice_number(text, text)',
  'DROP FUNCTION IF EXISTS fn_check_user_role_assignment() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_assignment_eligibility() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_review_eligibility() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_journal_balance() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_refund_transaction_limit() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_refund_limit() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_payment_allocation() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_booking_matches_quote() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_category_capacity() CASCADE',
  'DROP FUNCTION IF EXISTS fn_check_fare_totals() CASCADE',
];

export const m16: MigrationSpec = {
  frozen: true,
  ts: 1796001600000,
  name: 'CrossDomainConstraints',
  batch: '8.15 (cross-domain constraints and final integrity)',
  final: true,
  tables: [],
  post: CROSS_DOMAIN_FUNCTIONS,
  downPost: CROSS_DOMAIN_DOWN,
};

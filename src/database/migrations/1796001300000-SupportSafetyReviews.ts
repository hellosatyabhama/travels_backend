// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.12)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class SupportSafetyReviews1796001300000 implements MigrationInterface {
  name = 'SupportSafetyReviews1796001300000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE support_categories (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(60) NOT NULL,
        name VARCHAR(120) NOT NULL,
        default_priority TEXT NOT NULL DEFAULT 'normal',
        requires_booking BOOLEAN NOT NULL DEFAULT false,
        display_order SMALLINT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_support_categories PRIMARY KEY (id),
        CONSTRAINT ck_support_categories_default_priority CHECK (default_priority IN ('low', 'normal', 'high', 'urgent')),
        CONSTRAINT ck_support_categories_display_order_nonneg CHECK (display_order >= 0),
        CONSTRAINT ck_support_categories_status CHECK (status IN ('active', 'inactive'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_support_categories_code ON support_categories (code)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_support_categories_updated_at BEFORE UPDATE ON support_categories FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE support_categories IS 'CONFIGURATION: Support ticket categories. Seeded reference data.'
    `);
    await queryRunner.query(`
      CREATE TABLE support_tickets (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        ticket_number VARCHAR(20) NOT NULL DEFAULT fn_generate_reference('TK',8),
        requester_user_id UUID NOT NULL,
        requester_type TEXT NOT NULL,
        booking_id UUID,
        payment_order_id UUID,
        trip_id UUID,
        category_id UUID NOT NULL,
        subject VARCHAR(200) NOT NULL,
        description TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'normal',
        status TEXT NOT NULL DEFAULT 'open',
        assigned_to UUID,
        team VARCHAR(60),
        sla_due_at TIMESTAMPTZ,
        resolved_at TIMESTAMPTZ,
        closed_at TIMESTAMPTZ,
        reopened_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_support_tickets PRIMARY KEY (id),
        CONSTRAINT fk_support_tickets_requester_user_id FOREIGN KEY (requester_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_tickets_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_tickets_payment_order_id FOREIGN KEY (payment_order_id) REFERENCES payment_orders (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_tickets_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_tickets_category_id FOREIGN KEY (category_id) REFERENCES support_categories (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_tickets_assigned_to FOREIGN KEY (assigned_to) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_support_tickets_requester_type CHECK (requester_type IN ('customer', 'driver', 'fleet_partner')),
        CONSTRAINT ck_support_tickets_priority CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
        CONSTRAINT ck_support_tickets_status CHECK (status IN ('open', 'in_progress', 'pending_customer', 'escalated', 'resolved', 'closed')),
        CONSTRAINT ck_support_tickets_reopened_count_nonneg CHECK (reopened_count >= 0),
        CONSTRAINT ck_support_tickets_resolved_has_timestamp CHECK (status NOT IN ('resolved','closed') OR resolved_at IS NOT NULL),
        CONSTRAINT ck_support_tickets_closed_has_timestamp CHECK (status <> 'closed' OR closed_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_support_tickets_ticket_number ON support_tickets (ticket_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_tickets_requester_time ON support_tickets (requester_user_id, created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_tickets_queue ON support_tickets (status, priority, sla_due_at) WHERE status NOT IN ('resolved','closed')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_tickets_assignee ON support_tickets (assigned_to, status) WHERE assigned_to IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_tickets_booking ON support_tickets (booking_id) WHERE booking_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_tickets_payment_order_id_fk ON support_tickets (payment_order_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_tickets_trip_id_fk ON support_tickets (trip_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_tickets_category_id_fk ON support_tickets (category_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_support_tickets_updated_at BEFORE UPDATE ON support_tickets FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE support_tickets IS 'TRANSACTIONAL: Support tickets for customers, drivers and partners, optionally linked to booking/payment/trip.'
    `);
    await queryRunner.query(`
      CREATE TABLE support_ticket_messages (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        ticket_id UUID NOT NULL,
        author_user_id UUID NOT NULL,
        body TEXT NOT NULL,
        is_internal BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_support_ticket_messages PRIMARY KEY (id),
        CONSTRAINT fk_support_ticket_messages_ticket_id FOREIGN KEY (ticket_id) REFERENCES support_tickets (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_ticket_messages_author_user_id FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_messages_ticket_time ON support_ticket_messages (ticket_id, created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_messages_author_user_id_fk ON support_ticket_messages (author_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_support_ticket_messages_append_only BEFORE UPDATE OR DELETE ON support_ticket_messages FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE support_ticket_messages IS 'HISTORICAL: Append-only ticket conversation including internal notes.'
    `);
    await queryRunner.query(`
      CREATE TABLE support_ticket_assignments (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        ticket_id UUID NOT NULL,
        assigned_to UUID NOT NULL,
        assigned_by UUID,
        assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        unassigned_at TIMESTAMPTZ,
        CONSTRAINT pk_support_ticket_assignments PRIMARY KEY (id),
        CONSTRAINT fk_support_ticket_assignments_ticket_id FOREIGN KEY (ticket_id) REFERENCES support_tickets (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_ticket_assignments_assigned_to FOREIGN KEY (assigned_to) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_ticket_assignments_assigned_by FOREIGN KEY (assigned_by) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_support_ticket_assignments_one_active_per_ticket ON support_ticket_assignments (ticket_id) WHERE unassigned_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_assignments_assignee_active ON support_ticket_assignments (assigned_to) WHERE unassigned_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_assignments_assigned_by_fk ON support_ticket_assignments (assigned_by)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE support_ticket_assignments IS 'HISTORICAL: Assignment history of tickets; at most one active assignment.'
    `);
    await queryRunner.query(`
      CREATE TABLE support_ticket_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        ticket_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_support_ticket_status_history PRIMARY KEY (id),
        CONSTRAINT fk_support_ticket_status_history_ticket_id FOREIGN KEY (ticket_id) REFERENCES support_tickets (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_ticket_status_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_status_history_parent_time ON support_ticket_status_history (ticket_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_status_history_actor_user_id_fk ON support_ticket_status_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_support_ticket_status_history_append_only BEFORE UPDATE OR DELETE ON support_ticket_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE support_ticket_status_history IS 'HISTORICAL: Append-only ticket status transitions.'
    `);
    await queryRunner.query(`
      CREATE TABLE support_ticket_attachments (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        ticket_id UUID NOT NULL,
        message_id UUID,
        file_id UUID NOT NULL,
        uploaded_by UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_support_ticket_attachments PRIMARY KEY (id),
        CONSTRAINT fk_support_ticket_attachments_ticket_id FOREIGN KEY (ticket_id) REFERENCES support_tickets (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_ticket_attachments_message_id FOREIGN KEY (message_id) REFERENCES support_ticket_messages (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_ticket_attachments_file_id FOREIGN KEY (file_id) REFERENCES stored_files (id) ON DELETE RESTRICT,
        CONSTRAINT fk_support_ticket_attachments_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_support_ticket_attachments_ticket_file ON support_ticket_attachments (ticket_id, file_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_attachments_file ON support_ticket_attachments (file_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_attachments_message_id_fk ON support_ticket_attachments (message_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_support_ticket_attachments_uploaded_by_fk ON support_ticket_attachments (uploaded_by)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE support_ticket_attachments IS 'ASSOCIATION: Files attached to a ticket (explicit FKs, no polymorphism).'
    `);
    await queryRunner.query(`
      CREATE TABLE safety_incidents (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID,
        trip_id UUID,
        reported_by UUID NOT NULL,
        incident_type TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        location geometry(Point,4326),
        description TEXT,
        acknowledged_by UUID,
        acknowledged_at TIMESTAMPTZ,
        resolved_by UUID,
        resolved_at TIMESTAMPTZ,
        resolution_notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_safety_incidents PRIMARY KEY (id),
        CONSTRAINT fk_safety_incidents_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_safety_incidents_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_safety_incidents_reported_by FOREIGN KEY (reported_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_safety_incidents_acknowledged_by FOREIGN KEY (acknowledged_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_safety_incidents_resolved_by FOREIGN KEY (resolved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_safety_incidents_incident_type CHECK (incident_type IN ('sos', 'accident', 'harassment', 'breakdown', 'route_deviation', 'medical', 'other')),
        CONSTRAINT ck_safety_incidents_severity CHECK (severity IN ('low', 'medium', 'high', 'critical')),
        CONSTRAINT ck_safety_incidents_status CHECK (status IN ('open', 'acknowledged', 'in_progress', 'resolved', 'closed')),
        CONSTRAINT ck_safety_incidents_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90),
        CONSTRAINT ck_safety_incidents_ack_complete CHECK (status = 'open' OR (acknowledged_by IS NOT NULL AND acknowledged_at IS NOT NULL)),
        CONSTRAINT ck_safety_incidents_resolved_complete CHECK (status NOT IN ('resolved','closed') OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_safety_incidents_active ON safety_incidents (severity, created_at) WHERE status IN ('open','acknowledged','in_progress')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_safety_incidents_trip ON safety_incidents (trip_id) WHERE trip_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX gx_safety_incidents_location ON safety_incidents USING gist (location) WHERE location IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_safety_incidents_booking_id_fk ON safety_incidents (booking_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_safety_incidents_reported_by_fk ON safety_incidents (reported_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_safety_incidents_acknowledged_by_fk ON safety_incidents (acknowledged_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_safety_incidents_resolved_by_fk ON safety_incidents (resolved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_safety_incidents_updated_at BEFORE UPDATE ON safety_incidents FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE safety_incidents IS 'TRANSACTIONAL: Safety incidents (always highest operational priority).'
    `);
    await queryRunner.query(`
      CREATE TABLE safety_incident_events (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        safety_incident_id UUID NOT NULL,
        event_type TEXT NOT NULL,
        actor_user_id UUID,
        notes TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_safety_incident_events PRIMARY KEY (id),
        CONSTRAINT fk_safety_incident_events_safety_incident_id FOREIGN KEY (safety_incident_id) REFERENCES safety_incidents (id) ON DELETE RESTRICT,
        CONSTRAINT fk_safety_incident_events_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_safety_incident_events_event_type CHECK (event_type IN ('reported', 'acknowledged', 'escalated', 'contacted_user', 'contacted_authorities', 'note', 'resolved', 'closed'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_safety_incident_events_incident_time ON safety_incident_events (safety_incident_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_safety_incident_events_actor_user_id_fk ON safety_incident_events (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_safety_incident_events_append_only BEFORE UPDATE OR DELETE ON safety_incident_events FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE safety_incident_events IS 'HISTORICAL: Append-only event timeline of a safety incident.'
    `);
    await queryRunner.query(`
      CREATE TABLE sos_alerts (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        trip_id UUID,
        booking_id UUID,
        location geometry(Point,4326),
        status TEXT NOT NULL DEFAULT 'triggered',
        triggered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        acknowledged_by UUID,
        acknowledged_at TIMESTAMPTZ,
        safety_incident_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_sos_alerts PRIMARY KEY (id),
        CONSTRAINT fk_sos_alerts_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_sos_alerts_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_sos_alerts_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_sos_alerts_acknowledged_by FOREIGN KEY (acknowledged_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_sos_alerts_safety_incident_id FOREIGN KEY (safety_incident_id) REFERENCES safety_incidents (id) ON DELETE RESTRICT,
        CONSTRAINT ck_sos_alerts_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90),
        CONSTRAINT ck_sos_alerts_status CHECK (status IN ('triggered', 'acknowledged', 'resolved', 'false_alarm'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_sos_alerts_open ON sos_alerts (triggered_at) WHERE status IN ('triggered','acknowledged')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_sos_alerts_user_time ON sos_alerts (user_id, triggered_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_sos_alerts_trip_id_fk ON sos_alerts (trip_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_sos_alerts_booking_id_fk ON sos_alerts (booking_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_sos_alerts_acknowledged_by_fk ON sos_alerts (acknowledged_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_sos_alerts_safety_incident_id_fk ON sos_alerts (safety_incident_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_sos_alerts_updated_at BEFORE UPDATE ON sos_alerts FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE sos_alerts IS 'EVENT: SOS triggers with location snapshot. Response workflow is operational, not guaranteed emergency response.'
    `);
    await queryRunner.query(`
      CREATE TABLE emergency_contacts (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        full_name VARCHAR(150) NOT NULL,
        relationship VARCHAR(60),
        phone VARCHAR(16) NOT NULL,
        is_primary BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_emergency_contacts PRIMARY KEY (id),
        CONSTRAINT fk_emergency_contacts_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_emergency_contacts_phone_fmt CHECK (phone ~ '^\\+[1-9][0-9]{7,14}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_emergency_contacts_one_primary_per_user ON emergency_contacts (user_id) WHERE is_primary AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_emergency_contacts_user ON emergency_contacts (user_id) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_emergency_contacts_updated_at BEFORE UPDATE ON emergency_contacts FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE emergency_contacts IS 'MASTER: Emergency contacts of any platform user (customers and drivers share this single table).'
    `);
    await queryRunner.query(`
      CREATE TABLE reviews (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        trip_id UUID,
        reviewer_user_id UUID NOT NULL,
        review_target TEXT NOT NULL,
        driver_id UUID,
        rating SMALLINT NOT NULL,
        tags TEXT[] NOT NULL DEFAULT '{}'::text[],
        comment TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_reviews PRIMARY KEY (id),
        CONSTRAINT fk_reviews_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_reviews_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_reviews_reviewer_user_id FOREIGN KEY (reviewer_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_reviews_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT ck_reviews_review_target CHECK (review_target IN ('driver', 'trip_experience', 'customer')),
        CONSTRAINT ck_reviews_status CHECK (status IN ('pending', 'published', 'rejected', 'hidden')),
        CONSTRAINT ck_reviews_rating_scale CHECK (rating BETWEEN 1 AND 5),
        CONSTRAINT ck_reviews_driver_target_has_driver CHECK (review_target <> 'driver' OR driver_id IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_reviews_one_per_booking_reviewer_target ON reviews (booking_id, reviewer_user_id, review_target)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_reviews_driver_published ON reviews (driver_id, created_at DESC) WHERE driver_id IS NOT NULL AND status = 'published' AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_reviews_moderation ON reviews (created_at) WHERE status = 'pending'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_reviews_trip_id_fk ON reviews (trip_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_reviews_reviewer_user_id_fk ON reviews (reviewer_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_reviews_updated_at BEFORE UPDATE ON reviews FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE reviews IS 'TRANSACTIONAL: Ratings/reviews tied to a completed booking. One review per booking, reviewer and target.'
    `);
    await queryRunner.query(`
      CREATE TABLE review_responses (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        review_id UUID NOT NULL,
        responder_user_id UUID NOT NULL,
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_review_responses PRIMARY KEY (id),
        CONSTRAINT fk_review_responses_review_id FOREIGN KEY (review_id) REFERENCES reviews (id) ON DELETE RESTRICT,
        CONSTRAINT fk_review_responses_responder_user_id FOREIGN KEY (responder_user_id) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_review_responses_review ON review_responses (review_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_review_responses_responder_user_id_fk ON review_responses (responder_user_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE review_responses IS 'TRANSACTIONAL: Staff/driver responses to reviews.'
    `);
    await queryRunner.query(`
      CREATE TABLE review_moderation_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        review_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_review_moderation_history PRIMARY KEY (id),
        CONSTRAINT fk_review_moderation_history_review_id FOREIGN KEY (review_id) REFERENCES reviews (id) ON DELETE RESTRICT,
        CONSTRAINT fk_review_moderation_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_review_moderation_history_parent_time ON review_moderation_history (review_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_review_moderation_history_actor_user_id_fk ON review_moderation_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_review_moderation_history_append_only BEFORE UPDATE OR DELETE ON review_moderation_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE review_moderation_history IS 'HISTORICAL: Append-only review moderation trail.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS review_moderation_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS review_responses CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS reviews CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS emergency_contacts CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS sos_alerts CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS safety_incident_events CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS safety_incidents CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS support_ticket_attachments CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS support_ticket_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS support_ticket_assignments CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS support_ticket_messages CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS support_tickets CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS support_categories CASCADE
    `);
  }
}

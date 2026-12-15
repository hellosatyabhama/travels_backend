# Support and safety architecture (Phase 15.8-15.9)

## Support

Tables (existing): `support_categories`, `support_tickets`, `support_ticket_messages` (append-only, `is_internal`), `support_ticket_assignments`, `support_ticket_status_history`. `support_ticket_attachments` exists but no upload route does (DX-20).

* **Ownership.** A requester (customer or driver) sees only `requester_user_id = themselves`; another person's ticket is `404`. A ticket may reference a booking, a trip, or (customers only) a payment order; each reference is checked against ownership (customer: own booking; driver: a booking they are assigned to).
* **Internal notes.** Messages with `is_internal = true` are excluded **in SQL** from every requester query. Staff add them with `internal: true`. They never appear in outbox events, and the table is append-only (a database trigger).
* **Status machine.** `open → in_progress | pending_customer | escalated | resolved`; `in_progress → pending_customer | escalated | resolved`; `pending_customer → in_progress | escalated | resolved`; `escalated → in_progress | resolved`; `resolved → closed | open` (reopen); `closed` terminal. A requester reply reopens a resolved ticket and moves `pending_customer` back to `in_progress`.
* **Permissions.** `support:create` (requesters; staff roles do not hold it), `support:read` (queue and detail), `support:reply` (replies, notes, in_progress / pending_customer / escalated), `support:assign`, `support:resolve` (resolve, close, reopen). OPERATIONS may read but not reply.
* **No policy invented.** No SLA clock (`sla_due_at` stays NULL), no compensation, no refund entitlement. A payment or refund ticket is a conversation: refunds are requested and approved only through the Phase 14 workflow, and nothing in support code touches payments, refunds or bookings (a test asserts this).

## Safety

Tables (existing): `sos_alerts`, `safety_incidents`, `safety_incident_events` (append-only), `emergency_contacts`.

* **An SOS is a record and a queue item.** It creates an alert and a `high`-severity incident that staff see in their queue. **It does not contact the police, an ambulance or any responder, and the platform does not claim round-the-clock monitoring.** Every SOS and report response carries that notice. The internal event type `contacted_authorities` is excluded from every staff and customer view.
* **One open SOS per user and trip** (partial unique index): pressing twice returns the same alert.
* **Location.** Stored only when the user sends `latitude` and `longitude` together with the request. There is no tracking. Staff see it on the incident (`location.source` says it came from the reporter).
* **Reporter view.** Type, status, description and timestamps of their own report. Never severity, staff notes, resolution text or who responded.
* **Staff.** `safety:read` queue and detail; `safety:respond` acknowledge, start, escalate (internal, raises severity, notifies nobody), note, resolve and close (the last two need recent authentication). The first to acknowledge is the responsible person on record (DX-23). Resolve needs a prior acknowledgement; `falseAlarm` marks the SOS alert `false_alarm`.
* **Emergency contacts.** Owner CRUD, at most 5, one primary (a database partial unique index), E.164 phones. Responders read a reporter's contacts only through `GET /admin/safety/incidents/{id}/emergency-contacts` (`safety:respond`), and every read is audited (`safety.contacts_viewed`). Phone numbers never enter audit values or events.
* **Nothing is deleted** (DX-16). Evidence retention awaits a policy.

## Integration boundaries

* Phase 16 (tracking): may attach live location to an incident and compute route deviation; Phase 15 stores only an explicit snapshot.
* Phase 17 (notifications): consumes `support.*` and `safety.*` events; Phase 15 sends nothing.

# Notification event inventory, variable contracts and recipient resolution

Source of truth: `src/modules/notifications/core/registry.ts` (data only). Only events that a producer really publishes are registered.

## 1. Registered events (23 rules → 22 purposes)

| Module | Outbox event | Purpose (template `event_type`) | Recipient | Channels | Class |
|---|---|---|---|---|---|
| Booking | `booking.confirmed` | `booking.confirmed` | booking's customer | in_app, push, email | transactional |
| Booking | `booking.cancelled` | `booking.cancelled` | booking's customer | in_app, push, email | transactional |
| Booking | `booking.rescheduled` | `booking.rescheduled` | booking's customer | in_app, push, email | transactional |
| Booking | `booking.expired` (hold expiry) | `booking.expired` | booking's customer | in_app, push, email | transactional |
| Payment | `payment.captured` | `payment.captured` | booking's customer | in_app, push, email | transactional |
| Refund | `refund.initiated` | `refund.initiated` | booking's customer | in_app, push, email | transactional |
| Refund | `refund.succeeded` | `refund.processed` | booking's customer | in_app, push, email | transactional |
| Refund | `refund.failed` | `refund.failed` | booking's customer | in_app, push, email | transactional |
| Dispatch | `assignment.created` | `driver.assignment_offered` | the assignment's driver | in_app, push | operational |
| Dispatch | `assignment.withdrawn` | `driver.assignment_withdrawn` | the assignment's driver | in_app, push | operational |
| Dispatch | `assignment.accepted` | `driver.assigned` | booking's customer | in_app, push, email | operational |
| Trip | `trip.driver_arrived` | `driver.arrived` | booking's customer | in_app, push | operational |
| Trip | `trip.started` | `trip.started` | booking's customer | in_app, push | operational |
| Trip | `trip.completed` | `trip.completed` | booking's customer | in_app, push, email | operational |
| Support | `support.ticket_created` | `support.ticket_created` | ticket requester | in_app, email | operational |
| Support | `support.ticket_updated` (`by=staff`) | `support.ticket_updated` | ticket requester | in_app, push, email | operational |
| Support | `support.ticket_updated` (`by=requester`) | `support.ticket_updated` | ticket assignee only | in_app, push, email | operational |
| Safety | `safety.incident_resolved` | `safety.incident_resolved` | the incident's reporter | in_app | safety |
| Fleet | `fleet.driver.eligibility_changed` | `driver.eligibility_changed` | that driver | in_app, push | operational |
| Fleet | `fleet.document.expiring` / `expired` | `document.expiring` / `document.expired` | the owning driver (driver-owned documents only) | in_app, push | operational |
| Customer | `customer.status.changed` | `account.status_changed` | that user | in_app | security |
| Tracking | `tracking.session_started` | `tracking.session_started` | booking's customer | in_app | operational |

No event maps to SMS or WhatsApp. Payload `version` must equal the rule's version (1); any other version fails visibly instead of being guessed.

## 2. Variable contracts

Each purpose declares its variables with *required* and *lock-screen-safe* flags. Templates may only use declared variables; channels shown on a locked device (push, sms, whatsapp) may only use lock-screen-safe ones (e.g. `bookingNumber`, `ticketNumber`). Amounts (`amount`), `pickupAt`, `newPickupAt` are in-app/email only. Full list: `core/registry.ts` (`PURPOSES[…].variables`) and `notification-templates.md` §5.

## 3. Recipient resolution

Recipients are always derived from a relationship in the database, never from the payload:

| Kind | Resolution |
|---|---|
| booking customer | `bookings.customer_id → customer_profiles.user_id` for `payload.bookingId` (or the booking aggregate) |
| assignment driver | driver of the assignment named in the payload → `driver_profiles.user_id` |
| ticket requester / assignee | `support_tickets.requester_user_id` / `assigned_to` (the assignee only receives a customer-originated update; **never** "all support staff") |
| incident reporter | `safety_incidents.reported_by` |
| driver / document owner | `driver_profiles.user_id` (documents only when `ownerKind = driver`) |
| account user | `payload.userId` for `customer.status.changed` |

Identifiers copied from a payload (booking, trip) are kept only if the row exists. A staff-only support message is never sent to the customer (the rule's `when` checks `by`). Customer notifications never contain the driver's identity, phone, plate or pickup code.

## 4. Deferred events (not invented)

| Event | Reason |
|---|---|
| `auth.*` (registration, verification, reset, change, alerts) | Owned by the authentication module; secrets must not enter general notifications |
| Driver / vehicle / document approval or rejection | No outbox event is published yet |
| Fleet partner status change | Event exists but no partner contact user is linked (D-NOTIF-12) |
| `booking.reminder` | Reminder timing is an unapproved rule (D-NOTIF-11) |
| `payment.failed` | No such outbox event (needs a payments producer change) |
| `trip.cancelled` | Always follows `booking.cancelled`; would notify twice |
| Assignment rejected / expired | No outbox event |
| `safety.incident_reported/escalated/acknowledged/assigned` (staff alerts) | Needs an approved escalation policy; never "all administrators"; no claim that emergency services were contacted (D-NOTIF-14) |
| Tracking privacy stop / unavailable | Privacy-stop reasons must not reach customers or penalise drivers (D-NOTIF-15) |
| Invoice, earnings, payout (Phase 18) | Add `EventRule`/`PurposeDef` entries when Phase 18 publishes them |

SOS persistence does not depend on notifications in any way.

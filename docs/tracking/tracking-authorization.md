# Tracking authorization  [Implemented]

Every rule below is enforced on the server and exercised by `tracking-ingest`, `tracking-access` and `tracking-socket` e2e suites (executed this phase). Identity always comes from the verified token and the server's own tables, never from the request.

## Who may do what
| Actor | Permission | Additional condition (checked on every request) |
|---|---|---|
| Driver, share | `tracking:share` | Their own driver profile; the trip's **current, accepted** assignment; trip `driver_en_route`/`driver_arrived`/`in_progress`; their own vehicle from that assignment; a published notice and a fresh acknowledgement; an **active** session of theirs for that trip. |
| Customer, view | `tracking:read` | The booking belongs to the caller's customer profile. Anything else is `404`, identical to "does not exist". |
| OPERATIONS, ADMIN, SUPER_ADMIN, view | `tracking:read` | One named trip at a time. No list shows positions; no search by driver exists. |
| DISPATCHER, view | `tracking:read` | Only a trip whose **current** assignment (offered/accepted) this dispatcher created (`assigned_by`). Knowing a trip id is not enough; no history, close or approval. |
| SUPPORT (and any other staff role) view | `tracking:read` | **Case-gated** (below). |
| History | `tracking:history` | SUPER_ADMIN, ADMIN, OPERATIONS only; one named trip; window ≤ 1440 min; ≤ 500 points; purpose text; audited without coordinates. Case-gated roles are refused even if mis-granted. |
| Close / approve resume / partitions | `tracking:manage` | OPERATIONS, ADMIN, SUPER_ADMIN; recent step-up authentication; reason; audit. |

Customers, drivers, FINANCE and FLEET_PARTNER hold none of `tracking:history`, `tracking:manage`. Role totals: 9 roles, 110 permissions, 324 mappings (seed-synchronised; repeat seeding is stable).

## SUPPORT case gating (D-T09)
Access exists only while **all** are true, evaluated live from the real tables:
* a ticket with `assigned_to` = this employee, `status NOT IN ('resolved','closed')`, linked to the trip (`trip_id`) or its booking (`booking_id`), and the employee holds `support:reply`; **or** a safety incident on the trip with `acknowledged_by` = this employee, `status IN ('acknowledged','in_progress')`, and the employee holds `safety:respond`;
* the tracking session is active.

A ticket that merely exists, a ticket assigned to a colleague, or one that has been resolved, closed or reassigned grants nothing. Tested for HTTP (200 → 404 after each change) and for an open socket (revoked as `access_removed` within the revalidation interval).

## Authority of a session
A session is the only thing that authorises a location row. Database triggers end it, in the **same transaction**, when the trip becomes completed, cancelled, interrupted or no-show, or when the assignment is withdrawn or replaced; `closeOperationsForBooking` ends it for cancellation and reschedule. An ended session is terminal (trigger-enforced) and refuses every later insert (trigger-enforced). Redis and sockets are *consequences* of that commit and never the source of authority; a stale cache entry cannot restore authority because the cache is fenced when the session ends and every read is gated by the live session check.

## Linearization point
An ingest transaction locks driver (KEY SHARE), trip (KEY SHARE) and the session row (FOR SHARE) and re-reads `status` under that lock. `fn_end_tracking_sessions` takes the trip row `FOR UPDATE` and updates the session. A location therefore commits **before** the end (and may be delivered) or is **refused** after it; there is no interleaving that commits a row to an ended session (tested: privacy stop, reassignment, operator close and completion during concurrent ingestion).

Lock order is documented in `docs/dispatch/lock-order.md` (tracking session is step 11). A real deadlock between ingestion and the lifecycle was found during development and fixed by this ordering; the code treats SQLSTATE 40P01/40001 as retryable (two retries). Deadlock freedom is **not** claimed in general; see Phase 20.

## Sockets
Described in `websocket-event-contract.md`: independent authentication, per-subscription authorisation, in-memory revocation on commit-time NOTIFY, timer revalidation that fails closed.

## Not covered (by instruction)
Geofencing, proximity-triggered actions, penalties, notifications, SOS attachment, retention.

## Delivery-time authorisation (sockets)
Every location is re-authorised **per subscriber, from the database, before it is written to the socket** (authentication session, account, role/permission, customer ownership, dispatcher scope, SUPPORT case). A change therefore takes effect for the very next location, not at the next 30 s sweep. Linearization point: the `emit`, in the same synchronous step as the last in-memory check (`sub.revoked`, session id, deadline, token expiry), after the database answer. Authority that ends while the check is in flight (privacy stop, withdrawal, completion) clears `sub.sessionId` synchronously in `onEnded`, so the in-flight delivery is dropped. If the check cannot be completed, nothing is sent. Cost: about three small reads per subscriber per accepted event. Residual cases: (1) a message already written to the network cannot be recalled; (2) if a session is ended by a plain SQL update that issues no NOTIFY (not possible through the application, which always uses `fn_end_tracking_sessions`), at most one further point can reach an otherwise still-authorised subscriber until the next sweep. Tested: `tracking-hardening.e2e-spec.ts`.

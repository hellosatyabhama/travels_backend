# Phase 15 API inventory

56 new operations (documented total 296 + 56 = 352; the provider webhook route is intentionally not documented). All routes are under `/v1`, bearer-authenticated. `Idem` = `Idempotency-Key` required. `Step-up` = recent re-authentication required. Rates are per caller per window.

## Admin: dispatch and assignments (9 + 4 driver)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | /admin/dispatch/queue | dispatch:read | views awaiting, upcoming, assigned, reassignment, rejected, exceptions; filters serviceAreaId, vehicleCategoryId, from, to, q; sort; page |
| GET | /admin/dispatch/bookings/{bookingId} | dispatch:read | stops, readiness, requests with attempts, assignments, trip |
| GET | /admin/dispatch/bookings/{bookingId}/candidates | dispatch:read | pairing=standing\|any, includeRejected, limit |
| POST | /admin/dispatch/bookings/{bookingId}/assignments | dispatch:assign | Idem. 201 |
| GET | /admin/dispatch/bookings/{bookingId}/assignments | dispatch:read | full history |
| POST | /admin/dispatch/bookings/{bookingId}/escalate | dispatch:assign | marks the request escalated (internal) |
| GET | /admin/assignments/{id} | dispatch:read | with status history |
| POST | /admin/assignments/{id}/reassign | dispatch:reassign | Idem, Step-up, reason. Atomic |
| POST | /admin/assignments/{id}/cancel | dispatch:reassign | Idem, Step-up, reason. Withdraws; booking stays confirmed |
| GET | /driver/assignments | assignments:respond | scope offers\|upcoming\|history |
| GET | /driver/assignments/{id} | assignments:respond | own only (404 otherwise) |
| POST | /driver/assignments/{id}/accept | assignments:respond | Idem |
| POST | /driver/assignments/{id}/reject | assignments:respond | Idem, reason |

## Trips (6 driver + 3 customer + 4 admin)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | /driver/trips | trips:execute | in-flight trips |
| GET | /driver/trips/{id} | trips:execute | pickup code state only, never the code |
| POST | /driver/trips/{id}/en-route | trips:execute | 30/60 s |
| POST | /driver/trips/{id}/arrived | trips:execute | issues the code |
| POST | /driver/trips/{id}/start | trips:execute | body `{code, odometerStartKm?}`; 10/60 s |
| POST | /driver/trips/{id}/complete | trips:execute | body `{odometerEndKm?, remarks?, exceptionNote?}`; no fare |
| GET | /trips/booking/{bookingId} | bookings:read_own | driver first name + vehicle after acceptance |
| GET | /trips/booking/{bookingId}/pickup-code | bookings:read_own | the code; 20/60 s |
| POST | /trips/booking/{bookingId}/pickup-code/refresh | bookings:read_own | only when expired; 5/60 s |
| GET | /admin/trips | trips:read | status, bookingId filters |
| GET | /admin/trips/{id} | trips:read | history, events, completion evidence; no code |
| POST | /admin/trips/{id}/pickup-code/reissue | trips:manage | Step-up, reason |
| POST | /admin/trips/{id}/interrupt | trips:manage | Step-up, reason |

## Support (5 requester + 8 staff)

| Method | Path | Permission |
|---|---|---|
| GET | /support/categories | support:create |
| POST | /support/tickets | support:create (Idem) |
| GET | /support/tickets, /support/tickets/{id} | support:create (own only) |
| POST | /support/tickets/{id}/messages | support:create (Idem) |
| GET | /admin/support/tickets, /admin/support/tickets/{id} | support:read |
| POST | /admin/support/tickets/{id}/messages | support:reply (`internal` flag for notes) |
| POST | /admin/support/tickets/{id}/assign | support:assign |
| POST | /admin/support/tickets/{id}/status | support:reply |
| POST | /admin/support/tickets/{id}/resolve, /close, /reopen | support:resolve |

## Safety (8 requester + 9 staff)

| Method | Path | Permission |
|---|---|---|
| POST | /safety/sos | safety:trigger_sos (Idem) |
| POST | /safety/incidents | safety:trigger_sos (Idem) |
| GET | /safety/incidents, /safety/incidents/{id} | safety:trigger_sos (own only) |
| GET, POST | /safety/emergency-contacts | safety:trigger_sos |
| PATCH, DELETE | /safety/emergency-contacts/{id} | safety:trigger_sos |
| GET | /admin/safety/incidents, /admin/safety/incidents/{id} | safety:read |
| GET | /admin/safety/incidents/{id}/emergency-contacts | safety:respond (audited read) |
| POST | /admin/safety/incidents/{id}/acknowledge, /start, /escalate, /notes | safety:respond |
| POST | /admin/safety/incidents/{id}/resolve, /close | safety:respond + Step-up |

## Actor-permission matrix

| Capability | Customer | Driver | Dispatcher | Operations | Support | Admin / Super admin |
|---|---|---|---|---|---|---|
| Dispatch queue, candidates | no | no | read, assign, reassign | read, assign, reassign | no | all |
| Respond to assignment | no | yes (own) | no | no | no | all |
| Run a trip | no | yes (assigned) | no | no | no | all |
| Read trips | own booking's trip | own | read | read, manage | read | all |
| Re-issue pickup code / interrupt | no | no | no | yes (step-up) | no | yes (step-up) |
| Open and read own tickets | yes | yes | no | no | no | no (not requesters) |
| Support queue, reply, assign, resolve | no | no | no | read only | all | all |
| SOS, report, emergency contacts | yes | yes | no | no | no | no |
| Safety queue and response | no | no | no | respond | respond | all |

No new permission and no role-mapping change was needed (mappings stay 318). Fleet partners have no Phase 15 capability: partner self-service is not approved (D-01).

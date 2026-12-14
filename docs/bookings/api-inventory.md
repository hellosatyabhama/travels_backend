# Phase 13 API inventory and permissions

All routes are under `/v1`, bearer-protected. Money is integer paise; instants are ISO-8601 with an offset; business timezone `Asia/Kolkata`. "Idem" = a required `Idempotency-Key` header. "Step-up" = recent authentication required.

## Customer

| Method | Path | Permission | Idem | Notes |
|---|---|---|---|---|
| POST | `/bookings` | `bookings:create` | yes | body `{ quoteId, specialInstructions? }`; `201` |
| GET | `/bookings` | `bookings:read_own` | no | own bookings, newest first; `status`, `q`, `page`, `limit` |
| GET | `/bookings/:id` | `bookings:read_own` | no | another customer's id answers `404` |
| GET | `/bookings/:id/cancellation-preview` | `bookings:read_own` | no | estimate only |
| POST | `/bookings/:id/cancel` | `booking_changes:request` | yes | customer reasons `customer_request`/`other` |
| POST | `/bookings/:id/reschedule` | `booking_changes:request` | yes | body `{ newPickupAt, note? }`; `201` |

## Staff

| Method | Path | Permission | Step-up | Idem |
|---|---|---|---|---|
| GET | `/admin/bookings` | `bookings:read` | no | no |
| GET | `/admin/bookings/:id` | `bookings:read` | no | no |
| GET | `/admin/bookings/:id/cancellation-preview` | `bookings:read` | no | no |
| POST | `/admin/bookings/:id/cancel` | `bookings:cancel` | **yes** | yes |
| GET | `/admin/inventory/pools` | `inventory:read` | no | no |
| PUT | `/admin/inventory/pools` | `inventory:manage` | **yes** | no |
| GET | `/admin/inventory/availability` | `inventory:read` | no | no |
| POST | `/admin/inventory/expire-holds` | `inventory:manage` | **yes** | no |
| GET | `/admin/policies`, `/admin/policies/:id`, `/admin/policies/versions/:versionId` | `policies:read` | no | no |
| POST | `/admin/policies`, `/admin/policies/:id/versions` | `policies:manage` | no | no |
| PATCH | `/admin/policies/versions/:versionId` | `policies:manage` | no | no |
| POST | `/admin/policies/versions/:versionId/publish`, `/retire` | `policies:publish` | **yes** | no |

22 routes. **Deliberately absent** (verified by the Swagger contract test): any endpoint that confirms a payment, sets a booking status, or edits a booking price. Confirmation is the internal `BookingConfirmationService`.

## Permission changes

**None.** Existing seeds are reused: `bookings:create`, `bookings:read_own` and `booking_changes:request` are held by CUSTOMER, ADMIN and SUPER_ADMIN; `bookings:read` by ADMIN, SUPER_ADMIN, DISPATCHER, FINANCE, OPERATIONS and SUPPORT; `bookings:cancel`, `inventory:read` and `inventory:manage` by OPERATIONS, ADMIN and SUPER_ADMIN (DISPATCHER has `inventory:read` only); `policies:read`, `policies:manage` and `policies:publish` by ADMIN and SUPER_ADMIN only. `booking_changes:approve` (OPERATIONS) is unused in Phase 13 because no change needs staff approval yet. The role-permission mapping count is unchanged (318).

## Error codes (message prefix `CODE:`)

`IDEMPOTENCY_KEY_REQUIRED|INVALID|REUSED`, `IDEMPOTENCY_IN_PROGRESS` (409), `QUOTE_EXPIRED`, `QUOTE_NOT_ACTIVE`, `QUOTE_ALREADY_BOOKED` (409), `PICKUP_PASSED`, `CATEGORY_NOT_OFFERABLE`, `SERVICE_TYPE_NOT_OFFERABLE`, `SERVICE_AREA_NOT_OFFERABLE`, `CUSTOMER_NOT_ACTIVE`, `INVENTORY_NOT_CONFIGURED` (422), `INVENTORY_UNAVAILABLE` (409), `BOOKING_HOLD_NOT_CONFIGURED`, `PAYMENT_ADVANCE_NOT_CONFIGURED` (422), `PROMOTION_NOT_VALID`, `PROMOTION_LIMIT_REACHED`, `PROMOTION_CUSTOMER_LIMIT_REACHED`, `BOOKING_NOT_CANCELLABLE`, `BOOKING_NOT_RESCHEDULABLE`, `CHANGE_ALREADY_PENDING` (409), `RESCHEDULE_NOT_ALLOWED`, `RESCHEDULE_LIMIT_REACHED`, `RESCHEDULING_POLICY_NOT_CONFIGURED`, `CANCELLATION_POLICY_MISSING`, `POLICY_OVERLAP` (422), `HOLD_EXPIRED`, `PAYMENT_INSUFFICIENT` (internal contract).

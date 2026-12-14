# Driver availability, blocks, calendars and maintenance (Phase 11.19 - 11.21)

Availability is an **input to dispatch**, not a commitment. Nothing here cancels, reassigns or rewrites a booking assignment or a trip.

## 11.19 Driver availability (driver mobile app)

`GET /driver/availability`, `PUT /driver/availability` (permission `profile:manage`, which every driver keeps, so an ineligible driver can always go **offline**).

- `PUT { status?: 'online'|'offline', windows?: [{ dayOfWeek 0-6, startTime 'HH:MM', endTime 'HH:MM' | '24:00' }] }`. `windows` replaces the whole weekly schedule (empty list clears it); at most one window per weekday (`one_window_per_day` exclusion constraint); a window cannot cross midnight (split overnight shifts over two days, e.g. `22:00-24:00` and `00:00-06:00` on the next day); local business time (Asia/Kolkata). Replacing windows closes the previous rows (`valid_until = yesterday`) and inserts new rows valid from today, so history is kept.
- Going online is gated by the **live** eligibility evaluation: 409 `DRIVER_NOT_APPROVED`, `DOCUMENT_EXPIRED: <codes>` (the expired required documents are listed), or `DRIVER_NOT_ELIGIBLE: <blockers>`. Unapproved drivers cannot set windows either (`DRIVER_NOT_APPROVED`).
- `GET` returns `canGoOnline`, `blockers` and `blockingDocuments [{code, reason: missing|expired|rejected|awaiting_review}]` so the app can explain the problem.
- **Losing eligibility switches the driver offline** (inside `DriverEligibilityService.recompute`, with an `availability` history row `eligibility_lost:<cause>`). **Regaining it never switches the driver back online**; the driver does that.
- Every change writes `driver_status_history` (status_type `availability`), an audit row and a `fleet.driver.availability_changed` event (state only: no window contents).

## 11.20 Availability blocks and calendars (admin)

| Method | Path | Permission |
|---|---|---|
| POST | `/admin/availability-blocks` | `vehicles:manage` (vehicle) or `drivers:manage` (driver) |
| DELETE | `/admin/availability-blocks/{id}` | same, by the block's resource |
| GET | `/admin/vehicles/{id}/calendar?from&to` | `vehicles:read` |
| GET | `/admin/drivers/{id}/calendar?from&to` | `drivers:read` |

- Kinds staff may create: `operator_block` (vehicle or driver), `leave` and `temporary_unavailability` (driver only). `maintenance` blocks exist only as the mirror of a maintenance record; `hold`, `booked` and `buffer` belong to the booking flow (Phase 13) and cannot be created or released here.
- Window: `endsAt > startsAt`, not already ended, at most 366 days. A reason (5-500 characters) is mandatory and staff-only.
- Conflicts: 409 `AVAILABILITY_CONFLICT` when the resource already has an active block in the period (the `no_overlap` exclusion constraint); 409 `BLOCK_CONFLICTS_WITH_COMMITMENT` when a live (`offered`/`accepted`) booking assignment overlaps: **a block never overrides a commitment**, staff reassign first.
- The reverse is enforced by the database: `fn_check_assignment_eligibility` refuses a *new* booking assignment that overlaps an active `maintenance`, `operator_block`, `leave` or `temporary_unavailability` block of its driver or vehicle (migration `AssignmentAvailabilityGuard`). Both sides take the resource row lock first (see `lock-order.md`), so whichever commits first is seen by the other.
- Release keeps the row (`status released`, `released_at`). Maintenance blocks are released by completing or cancelling the maintenance record (422 `BLOCK_MANAGED_BY_MAINTENANCE`).
- Calendars: the range is at most 62 days (422 `RANGE_TOO_LARGE`), at most 500 items (`truncated: true` when cut), stable order (start, id). Items are active blocks, live booking assignments and active standing assignments overlapping the range. They carry ids, kinds, statuses and times only: **no customer data**. `reason` is the staff-only block reason.

## 11.21 Maintenance records (admin)

| Method | Path | Permission |
|---|---|---|
| GET | `/admin/vehicles/{id}/maintenance` | `vehicles:read` |
| POST | `/admin/vehicles/{id}/maintenance` | `vehicles:manage` |
| PATCH | `/admin/maintenance/{id}` | `vehicles:manage` |
| POST | `/admin/maintenance/{id}/start`, `/complete`, `/cancel` | `vehicles:manage` |

- Scheduling inserts the record and its mirrored `maintenance` block in **one transaction** (the vehicle row is locked `FOR UPDATE` first). Rescheduling moves the block with it. `complete` and `cancel` release the block immediately (a job that finishes early frees the vehicle). Records are never deleted.
- Transitions: `scheduled -> in_progress -> completed`, and `scheduled|in_progress -> cancelled` (reason mandatory). Anything else is 409 `MAINTENANCE_INVALID_TRANSITION`; closed records cannot be edited (`MAINTENANCE_CLOSED`).
- Scheduling over a live assignment is refused: 409 `MAINTENANCE_CONFLICTS_WITH_COMMITMENT`.
- Maintenance **does not change the vehicle's lifecycle status**: moving a vehicle to `maintenance` (D-35, with a reason) remains a separate, explicit staff decision. The calendar block is what stops new assignments over that window.
- Cost is stored in minor units (paise) and the odometer in kilometres; both optional, internal bookkeeping only.
- Audit and events: `fleet.maintenance.scheduled|updated|completed|cancelled` (state and ids only).

## No step-up for scheduling

Blocks and maintenance are routine operational scheduling and require the `manage` permission without a recent step-up. Lifecycle, approval, assignment and licence-rule changes (which alter eligibility) do require step-up.

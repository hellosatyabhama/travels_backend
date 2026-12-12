# Customer authorization

Guard chain (global, Phase 9): authenticate → account status (`active`) → assurance → role → **permission** → partner → driver eligibility → recent auth.

| Surface | Requirement | Ownership enforcement |
|---|---|---|
| `/me/**` | `profile:manage` | customer id derived from the token; all SQL filtered by it (404 for foreign ids) |
| `/me/deactivate`, `/me/deletion-request` (POST) | + recent authentication | – |
| `/public/legal-documents/**` | `@Public()` + rate limit | – |
| `/admin/customers` (GET) | `customers:read` | n/a (staff) |
| `/admin/customers/:id/status` | `customers:update` + recent auth | – |

Decisions: deny by default (missing token 401, missing permission 403); authorization uses permissions, not role names; `profile:manage` is also held by drivers, so `/me/*` additionally requires an existing customer profile (403 `CUSTOMER_PROFILE_REQUIRED`) – this namespace is customer-only in Phase 10 and a future driver profile must use its own route or an account-type switch; staff are limited by granular permissions, never “all customers” by role; partner scope does not apply (customers are platform-level). Tests: `test/customers/*` (anonymous, cross-customer, driver, staff roles, mass assignment, step-up).

# RBAC

Seed: 9 roles, **110** permissions, **324** mappings (Phase 16 added `tracking:history` and `tracking:manage`, each mapped to `SUPER_ADMIN`, `ADMIN` and `OPERATIONS` only (six mappings); `tracking:read` stays with CUSTOMER, DISPATCHER, SUPPORT, OPERATIONS, ADMIN and SUPER_ADMIN, DISPATCHER's live view is limited to trips it assigned, SUPPORT's is case-gated, see `docs/tracking/tracking-authorization.md`; the earlier 317 was later corrected to 318 by Phase 12/13 seed changes). Earlier detail: 315 from Phase 8 plus `OPERATIONS` → `fleet:approve` and `OPERATIONS` → `vehicles:approve`, approved Phase 11 decision D-02; verified by `test/database/auth-phase9.db-spec.ts`). Roles are scoped `platform` or `partner`; authorisation is by **permission**, not role name.

## Guards
Registered globally in `AuthModule` (deny by default; `@Public()` opts out). Execution order, after the existing global `RateLimitGuard` (so public routes remain rate limited):

1. `JwtAuthGuard` - bearer token, purpose, signature, session + user status from DB (401).
2. `AccountStatusGuard` - active account (403).
3. `AssuranceGuard` - `@RequireMfa()` and staff-MFA completion.
4. `RolesGuard` - `@Roles()` (rare; prefer permissions).
5. `PermissionsGuard` - `@RequirePermissions()` (all) / `@RequireAnyPermission()`; permissions loaded from the DB per request.
6. `PartnerScopeGuard` - `@PartnerScoped(param, permission)`.
7. `DriverEligibilityGuard` - `@RequireDriverEligibility()`; ineligible drivers only hold `documents:upload_own`, `profile:manage`, `support:create`.
8. `RecentAuthGuard` - `@RequireRecentAuth(seconds?)` → 403 `STEP_UP_REQUIRED`.

Decorators: `@Public()`, `@CurrentUser()`, `@CurrentSession()`, `@AuthPurpose()`. Helpers: `AuthorizationService.assertOwnerOrPermission(principal, ownerId, permission)` for resource ownership. 401 = missing/invalid authentication; 403 = insufficient authorisation. Client-supplied roles/permissions are never read.

Public: health endpoints, root, registration, login, Google, refresh, logout, verification, forgot/reset, MFA challenge verify, docs.

Role management: only `POST/DELETE /admin/users/:id/roles` (`users:assign_roles`, SUPER_ADMIN, MFA + step-up, no self-assignment, account-type/role compatibility enforced by DB triggers). Test-only probe routes (`test/support/probe.module.ts`) are never part of the application.

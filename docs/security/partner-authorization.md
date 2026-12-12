# Partner-scoped authorisation

Single source of truth: `fleet_partner_users` (membership) + `user_roles.partner_id` (scoped role). `PartnerAccessService` is the only writer:

- `resolve(principal, partnerId, perms)`: requires an **active** membership of an active `fleet_partner` user *and* a non-revoked partner-scoped role for that same partner holding the permissions. The partner id comes from the route; there is no "current partner" the client can switch to. Failure is always a generic 403 (no existence leak).
- `addMemberWithRole` / `endMembership` / `revokeRole` are transactional and ordered to satisfy the DB triggers (role requires membership; membership cannot end while scoped roles remain).
- Platform staff access partner data through platform permissions only (`assertPlatformOrPartner`), never by impersonating a membership.
- Public partner registration is **not** offered; `account_type = fleet_partner` users are provisioned by administrators in a future phase. No fleet management APIs were added.

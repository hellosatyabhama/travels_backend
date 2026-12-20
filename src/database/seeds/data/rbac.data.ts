/**
 * RBAC reference data. Production-safe: no credentials, no business amounts.
 * Seeding is additive and idempotent (keyed by role/permission code).
 */
export type AccountType = 'customer' | 'driver' | 'staff' | 'fleet_partner';

export interface RoleSeed {
  code: string;
  name: string;
  description: string;
  scope: 'platform' | 'partner';
  accountType: AccountType;
}

export const ROLES: RoleSeed[] = [
  { code: 'SUPER_ADMIN', name: 'Super administrator', description: 'Full platform control including role management. Provisioned manually; never self-registered.', scope: 'platform', accountType: 'staff' },
  { code: 'ADMIN', name: 'Administrator', description: 'Configures service areas, tariffs, approvals and integrations. Cannot manage roles or approve payouts.', scope: 'platform', accountType: 'staff' },
  { code: 'OPERATIONS', name: 'Operations', description: 'Manages bookings, dispatch, fleet availability and exceptions.', scope: 'platform', accountType: 'staff' },
  { code: 'DISPATCHER', name: 'Dispatcher', description: 'Assigns and reassigns drivers and vehicles.', scope: 'platform', accountType: 'staff' },
  { code: 'FINANCE', name: 'Finance', description: 'Payments, refunds, invoicing, earnings and payouts.', scope: 'platform', accountType: 'staff' },
  { code: 'SUPPORT', name: 'Support', description: 'Customer and driver support, safety response and review moderation.', scope: 'platform', accountType: 'staff' },
  { code: 'CUSTOMER', name: 'Customer', description: 'Self-service booking customer.', scope: 'platform', accountType: 'customer' },
  { code: 'DRIVER', name: 'Driver', description: 'Driver app user (operational access additionally requires approval/eligibility).', scope: 'platform', accountType: 'driver' },
  { code: 'FLEET_PARTNER', name: 'Fleet partner', description: 'Partner-scoped fleet operator access (self-service is a future phase).', scope: 'partner', accountType: 'fleet_partner' },
];

const p = (resource: string, ...actions: string[]) => actions.map((a) => ({ resource, action: a }));

export const PERMISSIONS: { resource: string; action: string; description?: string }[] = [
  ...p('users', 'read', 'create', 'update', 'disable', 'assign_roles'),
  ...p('roles', 'read', 'manage'),
  ...p('sessions', 'read', 'revoke'),
  ...p('customers', 'read', 'update', 'export'),
  ...p('consent', 'read', 'manage'),
  ...p('catalogue', 'read', 'manage'),
  ...p('service_areas', 'manage'),
  ...p('places', 'manage'),
  ...p('routes', 'manage'),
  ...p('vehicle_categories', 'manage'),
  ...p('packages', 'manage'),
  ...p('tariffs', 'read', 'manage', 'publish'),
  ...p('taxes', 'manage'),
  ...p('promotions', 'manage'),
  ...p('policies', 'read', 'manage', 'publish'),
  ...p('quotes', 'read', 'create'),
  ...p('bookings', 'read', 'read_own', 'create', 'create_on_behalf', 'update', 'cancel', 'confirm'),
  ...p('booking_changes', 'request', 'approve'),
  ...p('inventory', 'read', 'manage'),
  ...p('payments', 'read', 'pay', 'reconcile'),
  ...p('refunds', 'read', 'approve', 'process'),
  ...p('fleet', 'read', 'manage', 'approve'),
  ...p('vehicles', 'read', 'manage', 'approve'),
  ...p('drivers', 'read', 'manage', 'approve'),
  ...p('documents', 'review', 'upload_own'),
  ...p('availability', 'manage', 'manage_own'),
  ...p('dispatch', 'read', 'assign', 'reassign'),
  ...p('assignments', 'respond'),
  ...p('trips', 'read', 'manage', 'execute'),
  ...p('tracking', 'read', 'share', 'history', 'manage'),
  ...p('invoices', 'read', 'issue', 'credit_note'),
  ...p('earnings', 'read', 'read_own', 'manage'),
  ...p('payouts', 'read', 'request', 'approve'),
  ...p('support', 'read', 'create', 'reply', 'assign', 'resolve'),
  ...p('safety', 'read', 'respond', 'trigger_sos'),
  ...p('reviews', 'create', 'moderate'),
  ...p('notifications', 'manage_templates', 'send', 'read', 'retry', 'publish_templates', 'providers_read'),
  ...p('reports', 'read', 'export'),
  ...p('audit', 'read'),
  ...p('settings', 'read', 'manage'),
  ...p('cms', 'manage', 'publish'),
  ...p('enquiries', 'read', 'manage'),
  ...p('uploads', 'read', 'manage'),
  ...p('webhooks', 'read', 'replay'),
  ...p('profile', 'manage'),
  ...p('partner_fleet', 'read', 'manage'),
  ...p('partner_earnings', 'read'),
  // Phase 18 (finance). Sensitive ones (settlement approval, payout processing, destination verification, policy publication, exception resolution) are
  // held by FINANCE and SUPER_ADMIN only; the *_own ones are self-service and scoped to the authenticated beneficiary in code.
  ...p('invoices', 'read_own'),
  ...p('finance', 'manage_policies', 'reconcile', 'resolve_exceptions'),
  ...p('settlements', 'read', 'approve'),
  ...p('payouts', 'process', 'read_own', 'request_own'),
  ...p('payout_accounts', 'manage_own', 'verify'),
];

const code = (x: { resource: string; action: string }) => `${x.resource}:${x.action}`;
const ALL = PERMISSIONS.map(code);
const list = (s: string) => s.trim().split(/\s+/);

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  SUPER_ADMIN: ALL,
  ADMIN: ALL.filter((c) => !['roles:manage', 'users:assign_roles', 'payouts:approve', 'payouts:process', 'settlements:approve', 'payout_accounts:verify', 'finance:manage_policies', 'finance:resolve_exceptions'].includes(c)),
  OPERATIONS: list(`
    catalogue:read customers:read quotes:read bookings:read bookings:create_on_behalf bookings:update bookings:cancel bookings:confirm
    booking_changes:approve inventory:read inventory:manage payments:read refunds:read dispatch:read dispatch:assign dispatch:reassign
    trips:read trips:manage tracking:read tracking:history tracking:manage availability:manage vehicles:read vehicles:manage vehicles:approve drivers:read drivers:manage drivers:approve fleet:read fleet:approve
    documents:review support:read safety:read safety:respond enquiries:read enquiries:manage reports:read uploads:read
    notifications:read notifications:providers_read
  `),
  DISPATCHER: list(`
    bookings:read dispatch:read dispatch:assign dispatch:reassign trips:read tracking:read drivers:read vehicles:read
    availability:manage inventory:read
  `),
  FINANCE: list(`
    bookings:read customers:read tariffs:read taxes:manage payments:read payments:reconcile refunds:read refunds:approve refunds:process
    invoices:read invoices:issue invoices:credit_note earnings:read earnings:manage payouts:read payouts:request payouts:approve
    settlements:read settlements:approve payouts:process payout_accounts:verify finance:manage_policies finance:reconcile finance:resolve_exceptions
    reports:read reports:export uploads:read
  `),
  SUPPORT: list(`
    customers:read bookings:read payments:read refunds:read trips:read tracking:read support:read support:create support:reply
    support:assign support:resolve safety:read safety:respond reviews:moderate enquiries:read enquiries:manage notifications:send notifications:read
  `),
  CUSTOMER: list(`
    quotes:create bookings:create bookings:read_own booking_changes:request payments:pay support:create reviews:create profile:manage
    safety:trigger_sos tracking:read invoices:read_own
  `),
  DRIVER: list(`
    assignments:respond trips:execute tracking:share availability:manage_own documents:upload_own earnings:read_own
    support:create safety:trigger_sos profile:manage payouts:read_own payouts:request_own payout_accounts:manage_own
  `),
  FLEET_PARTNER: list(`partner_fleet:read partner_fleet:manage partner_earnings:read payouts:read_own payouts:request_own payout_accounts:manage_own`),
};

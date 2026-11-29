/**
 * Production-safe reference seeds. Deliberately contains NO tariff amounts,
 * cancellation fees, commission percentages, GST treatment, payout schedules,
 * service coverage or legal text: those are business decisions (see
 * docs/database/seed-data.md).
 */
export const COUNTRIES = [
  { iso2: 'IN', iso3: 'IND', name: 'India', currency_code: 'INR', phone_code: '+91' },
];

export const SERVICE_TYPES = [
  { code: 'LOCAL_HOURLY', name: 'Local hourly rental', trip_type: 'hourly_rental', billing_basis: 'hourly', requires_return: false, display_order: 10 },
  { code: 'AIRPORT_TRANSFER', name: 'Airport transfer', trip_type: 'airport_transfer', billing_basis: 'distance', requires_return: false, display_order: 20 },
  { code: 'OUTSTATION_ONE_WAY', name: 'Outstation one-way', trip_type: 'one_way', billing_basis: 'distance', requires_return: false, display_order: 30 },
  { code: 'OUTSTATION_ROUND_TRIP', name: 'Outstation round trip', trip_type: 'round_trip', billing_basis: 'distance', requires_return: true, display_order: 40 },
  { code: 'MULTI_DAY', name: 'Multi-day outstation', trip_type: 'multi_day', billing_basis: 'multi_day', requires_return: true, display_order: 50 },
];

// Capacities taken from the SRS examples (VEH-01). Created as DRAFT placeholders:
// vehicle class, luggage and amenities are business decisions.
export const VEHICLE_CATEGORIES = [4, 6, 7, 8, 10, 12, 16].map((seats, i) => ({
  code: `SEATER_${seats}`,
  name: `${seats}-seater`,
  vehicle_class: 'other',
  passenger_capacity: seats,
  rank_order: seats,
  display_order: (i + 1) * 10,
  description: 'Placeholder category: vehicle class, luggage allowance and amenities require business confirmation.',
}));

type OwnerType = 'vehicle' | 'driver' | 'fleet_partner';
export const DOCUMENT_TYPES: {
  code: string; owner_type: OwnerType; name: string; requires_expiry: boolean; is_required: boolean;
  blocks_assignment_when_expired: boolean; reminder_days_before_expiry: number | null;
}[] = [
  { code: 'VEHICLE_REGISTRATION', owner_type: 'vehicle', name: 'Registration certificate', requires_expiry: true, is_required: true, blocks_assignment_when_expired: true, reminder_days_before_expiry: 30 },
  { code: 'VEHICLE_INSURANCE', owner_type: 'vehicle', name: 'Insurance', requires_expiry: true, is_required: true, blocks_assignment_when_expired: true, reminder_days_before_expiry: 30 },
  { code: 'VEHICLE_FITNESS', owner_type: 'vehicle', name: 'Fitness certificate', requires_expiry: true, is_required: true, blocks_assignment_when_expired: true, reminder_days_before_expiry: 30 },
  { code: 'VEHICLE_PERMIT', owner_type: 'vehicle', name: 'Permit', requires_expiry: true, is_required: false, blocks_assignment_when_expired: true, reminder_days_before_expiry: 30 },
  { code: 'VEHICLE_POLLUTION', owner_type: 'vehicle', name: 'Pollution under control certificate', requires_expiry: true, is_required: false, blocks_assignment_when_expired: false, reminder_days_before_expiry: 15 },
  { code: 'DRIVER_LICENCE', owner_type: 'driver', name: 'Driving licence', requires_expiry: true, is_required: true, blocks_assignment_when_expired: true, reminder_days_before_expiry: 30 },
  { code: 'DRIVER_IDENTITY', owner_type: 'driver', name: 'Identity proof', requires_expiry: false, is_required: true, blocks_assignment_when_expired: false, reminder_days_before_expiry: null },
  { code: 'DRIVER_POLICE_VERIFICATION', owner_type: 'driver', name: 'Police verification', requires_expiry: true, is_required: false, blocks_assignment_when_expired: false, reminder_days_before_expiry: 30 },
  { code: 'PARTNER_BUSINESS_REGISTRATION', owner_type: 'fleet_partner', name: 'Business registration', requires_expiry: false, is_required: false, blocks_assignment_when_expired: false, reminder_days_before_expiry: null },
  { code: 'PARTNER_PAN', owner_type: 'fleet_partner', name: 'PAN card', requires_expiry: false, is_required: false, blocks_assignment_when_expired: false, reminder_days_before_expiry: null },
  { code: 'PARTNER_GST_CERTIFICATE', owner_type: 'fleet_partner', name: 'GST registration certificate', requires_expiry: false, is_required: false, blocks_assignment_when_expired: false, reminder_days_before_expiry: null },
];

export const SUPPORT_CATEGORIES = [
  { code: 'BOOKING_ISSUE', name: 'Booking issue', default_priority: 'normal', requires_booking: true },
  { code: 'PAYMENT_ISSUE', name: 'Payment issue', default_priority: 'high', requires_booking: false },
  { code: 'REFUND_QUERY', name: 'Refund query', default_priority: 'normal', requires_booking: true },
  { code: 'INVOICE_QUERY', name: 'Invoice query', default_priority: 'normal', requires_booking: true },
  { code: 'DRIVER_CONDUCT', name: 'Driver conduct', default_priority: 'high', requires_booking: true },
  { code: 'VEHICLE_ISSUE', name: 'Vehicle issue', default_priority: 'normal', requires_booking: true },
  { code: 'TRIP_DELAY', name: 'Trip delay', default_priority: 'normal', requires_booking: true },
  { code: 'SAFETY_CONCERN', name: 'Safety concern', default_priority: 'urgent', requires_booking: false },
  { code: 'ACCOUNT_ISSUE', name: 'Account issue', default_priority: 'normal', requires_booking: false },
  { code: 'DRIVER_PAYOUT_QUERY', name: 'Driver payout query', default_priority: 'normal', requires_booking: false },
  { code: 'DRIVER_EARNINGS_DISPUTE', name: 'Driver earnings dispute', default_priority: 'normal', requires_booking: false },
  { code: 'OTHER', name: 'Other', default_priority: 'low', requires_booking: false },
].map((c, i) => ({ ...c, display_order: (i + 1) * 10 }));

export const PRICING_COMPONENTS = [
  { code: 'base_fare', name: 'Base fare', component_kind: 'charge', default_charge_status: 'included' },
  { code: 'distance_charge', name: 'Distance charge', component_kind: 'charge', default_charge_status: 'included' },
  { code: 'hourly_charge', name: 'Hourly charge', component_kind: 'charge', default_charge_status: 'included' },
  { code: 'extra_km_charge', name: 'Extra distance charge', component_kind: 'charge', default_charge_status: 'payable_at_actual' },
  { code: 'extra_hour_charge', name: 'Extra hour charge', component_kind: 'charge', default_charge_status: 'payable_at_actual' },
  { code: 'driver_allowance', name: 'Driver allowance', component_kind: 'charge', default_charge_status: 'included' },
  { code: 'night_charge', name: 'Night charge', component_kind: 'charge', default_charge_status: 'estimated' },
  { code: 'waiting_charge', name: 'Waiting charge', component_kind: 'charge', default_charge_status: 'payable_at_actual' },
  { code: 'toll', name: 'Toll', component_kind: 'charge', default_charge_status: 'payable_at_actual' },
  { code: 'parking', name: 'Parking', component_kind: 'charge', default_charge_status: 'payable_at_actual' },
  { code: 'permit_fee', name: 'Inter-state permit fee', component_kind: 'charge', default_charge_status: 'payable_at_actual' },
  { code: 'surcharge', name: 'Surcharge', component_kind: 'charge', default_charge_status: 'included' },
  { code: 'platform_fee', name: 'Platform fee', component_kind: 'fee', default_charge_status: 'included' },
  { code: 'tax', name: 'Tax', component_kind: 'tax', default_charge_status: 'included' },
  { code: 'promo_discount', name: 'Promotional discount', component_kind: 'discount', default_charge_status: 'included' },
  { code: 'manual_adjustment', name: 'Manual adjustment', component_kind: 'adjustment', default_charge_status: 'included' },
].map((c, i) => ({ ...c, display_order: (i + 1) * 10 }));

// Template DEFINITIONS only (no copy text: wording/translations are business content).
const EVENTS = [
  'booking.confirmed', 'booking.cancelled', 'booking.reminder', 'driver.assigned', 'driver.arrived',
  'trip.started', 'trip.completed', 'payment.captured', 'payment.failed', 'refund.processed',
];
export const NOTIFICATION_TEMPLATES = EVENTS.flatMap((event) =>
  ['in_app', 'email', 'push'].map((channel) => ({
    code: `${event.replace('.', '_')}_${channel}`,
    event_type: event,
    channel,
    name: `${event} (${channel})`,
  })),
);

// Non-secret defaults. Values are set once; later edits create new setting_versions.
export const SETTINGS: { key: string; value_type: string; is_feature_flag: boolean; description: string; value: unknown }[] = [
  { key: 'business.default_currency', value_type: 'string', is_feature_flag: false, description: 'Default ISO 4217 currency code', value: 'INR' },
  { key: 'business.timezone', value_type: 'string', is_feature_flag: false, description: 'Default business timezone (IANA)', value: 'Asia/Kolkata' },
  { key: 'business.default_language', value_type: 'string', is_feature_flag: false, description: 'Default content language', value: 'en' },
  { key: 'features.book_now_enabled', value_type: 'boolean', is_feature_flag: true, description: 'Instant Book Now (future phase)', value: false },
  { key: 'features.fleet_partner_portal_enabled', value_type: 'boolean', is_feature_flag: true, description: 'Fleet partner self-service portal (future phase)', value: false },
  { key: 'features.auto_dispatch_enabled', value_type: 'boolean', is_feature_flag: true, description: 'Automatic dispatch (future phase)', value: false },
];

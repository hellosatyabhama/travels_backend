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

// Placeholder categories from the SRS seat examples (VEH-01). Created as DRAFT: kept as seeded, never renamed or removed.
const PLACEHOLDER_CATEGORIES = [4, 6, 7, 8, 10, 12, 16].map((seats, i) => ({
  code: `SEATER_${seats}`,
  name: `${seats}-seater`,
  vehicle_class: 'other',
  min_passenger_capacity: null as number | null,
  passenger_capacity: seats,
  ac_available: true,
  operating_eligibility: 'eligible',
  rank_order: seats,
  display_order: (i + 1) * 10,
  description: 'Placeholder category: vehicle class, luggage allowance and amenities require business confirmation.',
}));

// Approved launch catalogue (decisions D-04 / D-25, revised to include two-wheelers). Created as DRAFT: staff activate them
// (step-up required) once the business confirms luggage and amenities. Capacity counts passengers; the driver or rider is excluded.
// Luggage is 0 (zero is a permitted allowance) and air conditioning is not offered on two-wheelers. Display order 1-9 lists them first.
const LAUNCH_CATEGORIES: { code: string; name: string; vehicle_class: string; min: number; max: number; ac: boolean; rank: number }[] = [
  { code: 'BIKE', name: 'Bike', vehicle_class: 'motorcycle', min: 1, max: 1, ac: false, rank: 1 },
  { code: 'SCOOTY', name: 'Scooty', vehicle_class: 'scooter', min: 1, max: 1, ac: false, rank: 2 },
  { code: 'HATCHBACK', name: 'Hatchback', vehicle_class: 'hatchback', min: 4, max: 4, ac: true, rank: 4 },
  { code: 'SEDAN', name: 'Sedan', vehicle_class: 'sedan', min: 4, max: 4, ac: true, rank: 5 },
  { code: 'COMPACT_SUV', name: 'Compact SUV', vehicle_class: 'suv', min: 4, max: 5, ac: true, rank: 6 },
  { code: 'SUV', name: 'SUV', vehicle_class: 'suv', min: 6, max: 7, ac: true, rank: 7 },
  { code: 'MPV', name: 'MPV', vehicle_class: 'mpv', min: 6, max: 7, ac: true, rank: 8 },
  { code: 'TRAVELLER', name: 'Traveller', vehicle_class: 'tempo_traveller', min: 8, max: 12, ac: true, rank: 12 },
  { code: 'MINI_BUS', name: 'Mini Bus', vehicle_class: 'mini_bus', min: 13, max: 16, ac: true, rank: 16 },
];

export const VEHICLE_CATEGORIES = [
  ...LAUNCH_CATEGORIES.map((c, i) => ({
    code: c.code, name: c.name, vehicle_class: c.vehicle_class, min_passenger_capacity: c.min as number | null, passenger_capacity: c.max,
    ac_available: c.ac, operating_eligibility: ['motorcycle', 'scooter'].includes(c.vehicle_class) ? 'compliance_pending' : 'eligible', // D-29: two-wheelers need compliance verification before customer use
    rank_order: c.rank, display_order: i + 1,
    description: 'Launch category (draft): luggage allowance and amenities are to be confirmed by the business before activation.',
  })),
  ...PLACEHOLDER_CATEGORIES,
];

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
// Phase 17: additional DEFINITIONS (still no copy text) for the purposes the notification registry maps real events to. Additive: the original 30 are unchanged.
const EXTRA_PURPOSES: [string, string[]][] = [
  ['booking.rescheduled', ['in_app', 'email', 'push']], ['booking.expired', ['in_app', 'email', 'push']],
  ['refund.initiated', ['in_app', 'email', 'push']], ['refund.failed', ['in_app', 'email', 'push']],
  ['driver.assignment_offered', ['in_app', 'push']], ['driver.assignment_withdrawn', ['in_app', 'push']],
  ['support.ticket_created', ['in_app', 'email']], ['support.ticket_updated', ['in_app', 'email', 'push']],
  ['safety.incident_resolved', ['in_app']], ['driver.eligibility_changed', ['in_app', 'push']],
  ['document.expiring', ['in_app', 'push']], ['document.expired', ['in_app', 'push']],
  ['account.status_changed', ['in_app']], ['tracking.session_started', ['in_app']],
];
export const NOTIFICATION_TEMPLATES = [
  ...EVENTS.map((e): [string, string[]] => [e, ['in_app', 'email', 'push']]),
  ...EXTRA_PURPOSES,
].flatMap(([event, channels]) =>
  channels.map((channel) => ({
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

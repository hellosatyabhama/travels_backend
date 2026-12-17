import type { ActionScreen, Channel, Classification } from './types';

/**
 * THE central notification event registry. Everything the platform knows about an event lives here, as data, so adding an event (Phase 18: invoice,
 * earnings, payout) means adding entries, never touching the orchestrator.
 *
 * Only events that REALLY exist in the outbox today are registered (verified against the producers, see docs/notifications/notification-event-inventory.md).
 * Events the business asked for that no producer emits yet are listed in DEFERRED_EVENTS with the reason; none is invented.
 *
 * A "purpose" is what the person is told (it is also the template `event_type`); an event may map to more than one purpose via `when`.
 */
export type RecipientKind =
  | 'booking_customer'      // the customer who owns payload.bookingId (or the booking aggregate)
  | 'assignment_driver'     // the driver of the assignment (payload.driverId)
  | 'driver_profile_user'   // the user of payload.driverId
  | 'document_owner_driver' // the driver user owning the document (only when ownerKind = driver)
  | 'ticket_requester'      // support_tickets.requester_user_id
  | 'ticket_assignee'       // support_tickets.assigned_to (an existing operational relationship, never "all staff")
  | 'incident_reporter'     // safety_incidents.reported_by
  | 'account_user';         // payload.userId

export interface VariableDef {
  required: boolean;
  /** Safe to show on a locked screen / in an SMS (push, sms, whatsapp). false = in-app and e-mail only. */
  lockScreenSafe: boolean;
  description: string;
}

export interface PurposeDef {
  purpose: string;
  classification: Classification;
  /** Preference category (notification_preferences.event_category) and inbox filter. */
  category: string;
  channels: Channel[];
  variables: Record<string, VariableDef>;
  action: { screen: ActionScreen; idFrom: string | null } | null;
  description: string;
}

export interface EventRule {
  eventType: string;
  /** Payload contract version this rule was written for. A different version is not guessed at: it fails visibly. */
  version: number;
  purpose: string;
  recipient: RecipientKind;
  /** payload keys that must be present (strings) */
  requires: string[];
  when?: (payload: Record<string, unknown>) => boolean;
  /** variable name -> payload key. Money is rendered from `amountMinor` + `currency`. */
  vars?: Record<string, string>;
  /** where the id of the action target comes from in the payload */
  idempotencyKey?: string;
}

const v = (required: boolean, lockScreenSafe: boolean, description: string): VariableDef => ({ required, lockScreenSafe, description });
const BOOKING_NO = v(true, true, 'Booking number (e.g. SB-000123); not a secret');

export const PURPOSES: Record<string, PurposeDef> = Object.fromEntries(([
  { purpose: 'booking.confirmed', classification: 'transactional', category: 'booking', channels: ['in_app', 'push', 'email'], variables: { bookingNumber: BOOKING_NO, pickupAt: v(false, false, 'Pickup time, ISO 8601 (UTC)') }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'Booking confirmed' },
  { purpose: 'booking.cancelled', classification: 'transactional', category: 'booking', channels: ['in_app', 'push', 'email'], variables: { bookingNumber: BOOKING_NO }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'Booking cancelled' },
  { purpose: 'booking.rescheduled', classification: 'transactional', category: 'booking', channels: ['in_app', 'push', 'email'], variables: { bookingNumber: BOOKING_NO, newPickupAt: v(false, false, 'New pickup time, ISO 8601 (UTC)') }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'Booking rescheduled' },
  { purpose: 'booking.expired', classification: 'transactional', category: 'booking', channels: ['in_app', 'push', 'email'], variables: { bookingNumber: BOOKING_NO }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'Booking hold expired' },
  { purpose: 'payment.captured', classification: 'transactional', category: 'payment', channels: ['in_app', 'push', 'email'], variables: { amount: v(true, false, 'Amount with currency, e.g. INR 1050.00'), bookingNumber: v(false, true, 'Booking number') }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'Payment confirmed (from verified payment state only)' },
  { purpose: 'refund.initiated', classification: 'transactional', category: 'refund', channels: ['in_app', 'push', 'email'], variables: { amount: v(true, false, 'Refund amount with currency') }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'Refund started' },
  { purpose: 'refund.processed', classification: 'transactional', category: 'refund', channels: ['in_app', 'push', 'email'], variables: { amount: v(true, false, 'Refund amount with currency') }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'Refund completed' },
  { purpose: 'refund.failed', classification: 'transactional', category: 'refund', channels: ['in_app', 'push', 'email'], variables: { amount: v(true, false, 'Refund amount with currency') }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'Refund failed (customer is told only that it is being looked at)' },
  { purpose: 'driver.assignment_offered', classification: 'operational', category: 'dispatch', channels: ['in_app', 'push'], variables: { bookingNumber: BOOKING_NO }, action: { screen: 'assignment', idFrom: 'assignmentId' }, description: 'A trip is offered to the driver' },
  { purpose: 'driver.assignment_withdrawn', classification: 'operational', category: 'dispatch', channels: ['in_app', 'push'], variables: { bookingNumber: BOOKING_NO }, action: { screen: 'assignment', idFrom: 'assignmentId' }, description: 'An offered/accepted trip was withdrawn' },
  { purpose: 'driver.assigned', classification: 'operational', category: 'trip', channels: ['in_app', 'push', 'email'], variables: { bookingNumber: BOOKING_NO }, action: { screen: 'booking', idFrom: 'bookingId' }, description: 'A driver has been assigned (no driver identity is included)' },
  { purpose: 'driver.arrived', classification: 'operational', category: 'trip', channels: ['in_app', 'push'], variables: { bookingNumber: BOOKING_NO }, action: { screen: 'trip', idFrom: 'tripId' }, description: 'Driver has arrived (never contains the pickup code)' },
  { purpose: 'trip.started', classification: 'operational', category: 'trip', channels: ['in_app', 'push'], variables: { bookingNumber: BOOKING_NO }, action: { screen: 'trip', idFrom: 'tripId' }, description: 'Trip started' },
  { purpose: 'trip.completed', classification: 'operational', category: 'trip', channels: ['in_app', 'push', 'email'], variables: { bookingNumber: BOOKING_NO }, action: { screen: 'trip', idFrom: 'tripId' }, description: 'Trip completed' },
  { purpose: 'support.ticket_created', classification: 'operational', category: 'support', channels: ['in_app', 'email'], variables: { ticketNumber: v(true, true, 'Ticket number') }, action: { screen: 'ticket', idFrom: 'ticketId' }, description: 'Ticket received' },
  { purpose: 'support.ticket_updated', classification: 'operational', category: 'support', channels: ['in_app', 'push', 'email'], variables: { ticketNumber: v(true, true, 'Ticket number') }, action: { screen: 'ticket', idFrom: 'ticketId' }, description: 'Ticket has a new authorised update (never an internal note)' },
  { purpose: 'safety.incident_resolved', classification: 'safety', category: 'safety', channels: ['in_app'], variables: {}, action: { screen: 'safety', idFrom: 'incidentId' }, description: 'Reported incident marked resolved (in-app only until the safety communications policy is approved)' },
  { purpose: 'driver.eligibility_changed', classification: 'operational', category: 'fleet', channels: ['in_app', 'push'], variables: {}, action: { screen: 'account', idFrom: null }, description: 'Driver eligibility changed (no reasons or document details)' },
  { purpose: 'document.expiring', classification: 'operational', category: 'fleet', channels: ['in_app', 'push'], variables: {}, action: { screen: 'document', idFrom: 'documentId' }, description: 'A document is nearing expiry (no document number or type detail)' },
  { purpose: 'document.expired', classification: 'operational', category: 'fleet', channels: ['in_app', 'push'], variables: {}, action: { screen: 'document', idFrom: 'documentId' }, description: 'A document has expired' },
  { purpose: 'account.status_changed', classification: 'security', category: 'account', channels: ['in_app'], variables: {}, action: { screen: 'account', idFrom: null }, description: 'Account status changed' },
  { purpose: 'tracking.session_started', classification: 'operational', category: 'trip', channels: ['in_app'], variables: { bookingNumber: v(false, true, 'Booking number') }, action: { screen: 'trip', idFrom: 'tripId' }, description: 'Live tracking is available (no location of any kind)' },
] as PurposeDef[]).map((p) => [p.purpose, p]));

const evt = (eventType: string, purpose: string, recipient: RecipientKind, requires: string[], more: Partial<EventRule> = {}): EventRule =>
  ({ eventType, version: 1, purpose, recipient, requires, ...more });

export const EVENT_RULES: EventRule[] = [
  evt('booking.confirmed', 'booking.confirmed', 'booking_customer', ['bookingNumber'], { vars: { bookingNumber: 'bookingNumber', pickupAt: 'pickupAt' } }),
  evt('booking.cancelled', 'booking.cancelled', 'booking_customer', ['bookingNumber'], { vars: { bookingNumber: 'bookingNumber' } }),
  evt('booking.rescheduled', 'booking.rescheduled', 'booking_customer', ['bookingNumber'], { vars: { bookingNumber: 'bookingNumber', newPickupAt: 'newPickupAt' } }),
  evt('booking.expired', 'booking.expired', 'booking_customer', ['bookingNumber'], { vars: { bookingNumber: 'bookingNumber' } }),
  evt('payment.captured', 'payment.captured', 'booking_customer', ['bookingId', 'amountMinor', 'currency'], { vars: { amount: 'amountMinor' } }),
  evt('refund.initiated', 'refund.initiated', 'booking_customer', ['bookingId', 'amountMinor', 'currency'], { vars: { amount: 'amountMinor' } }),
  evt('refund.succeeded', 'refund.processed', 'booking_customer', ['bookingId', 'amountMinor', 'currency'], { vars: { amount: 'amountMinor' } }),
  evt('refund.failed', 'refund.failed', 'booking_customer', ['bookingId', 'amountMinor', 'currency'], { vars: { amount: 'amountMinor' } }),
  evt('assignment.created', 'driver.assignment_offered', 'assignment_driver', ['bookingId', 'assignmentId', 'driverId']),
  evt('assignment.withdrawn', 'driver.assignment_withdrawn', 'assignment_driver', ['bookingId', 'assignmentId', 'driverId']),
  evt('assignment.accepted', 'driver.assigned', 'booking_customer', ['bookingId', 'assignmentId']),
  evt('trip.driver_arrived', 'driver.arrived', 'booking_customer', ['bookingId', 'tripId']),
  evt('trip.started', 'trip.started', 'booking_customer', ['bookingId', 'tripId']),
  evt('trip.completed', 'trip.completed', 'booking_customer', ['bookingId', 'tripId']),
  evt('support.ticket_created', 'support.ticket_created', 'ticket_requester', ['ticketId', 'ticketNumber'], { vars: { ticketNumber: 'ticketNumber' } }),
  evt('support.ticket_updated', 'support.ticket_updated', 'ticket_requester', ['ticketId'], { when: (p) => p.by === 'staff' }),
  evt('support.ticket_updated', 'support.ticket_updated', 'ticket_assignee', ['ticketId'], { when: (p) => p.by === 'requester' }),
  evt('safety.incident_resolved', 'safety.incident_resolved', 'incident_reporter', ['incidentId']),
  evt('fleet.driver.eligibility_changed', 'driver.eligibility_changed', 'driver_profile_user', ['driverId'], { when: (p) => typeof p.to === 'string' && p.to !== p.from }),
  evt('fleet.document.expiring', 'document.expiring', 'document_owner_driver', ['documentId', 'ownerId', 'ownerKind'], { when: (p) => p.ownerKind === 'driver' }),
  evt('fleet.document.expired', 'document.expired', 'document_owner_driver', ['documentId', 'ownerId', 'ownerKind'], { when: (p) => p.ownerKind === 'driver' }),
  evt('customer.status.changed', 'account.status_changed', 'account_user', ['userId']),
  evt('tracking.session_started', 'tracking.session_started', 'booking_customer', ['tripId']),
];

/** Requested by the business brief but with NO producer / no safe recipient today. Not registered, never invented. */
export const DEFERRED_EVENTS: { event: string; reason: string }[] = [
  { event: 'auth.* (registration, verification, password reset/change, security alerts)', reason: 'Owned by the authentication module (auth.email.*, secret material, own worker). Deliberately NOT routed through general notifications.' },
  { event: 'driver / vehicle / document approval or rejection', reason: 'No outbox event is published for these decisions yet (only onboarding_submitted, eligibility_changed, expiring, expired). Needs a producer change in the fleet module.' },
  { event: 'fleet partner status changes', reason: 'fleet.partner.status_changed exists, but partner self-service is disabled and no partner contact user is linked; recipient undefined.' },
  { event: 'booking.reminder (upcoming trip)', reason: 'Reminder timing is an unapproved business rule (D-NOTIF-11). The seeded template exists; no scheduler is implemented.' },
  { event: 'payment.failed', reason: 'No payment.failed outbox event exists (payment.exception_opened is internal). Needs a producer change.' },
  { event: 'trip.cancelled', reason: 'Always follows booking.cancelled (same cause); registering it would notify the customer twice.' },
  { event: 'assignment rejected / expired', reason: 'No outbox events are published for rejection or expiry.' },
  { event: 'safety.incident_reported / escalated / acknowledged / assigned', reason: 'Staff recipients need an approved safety escalation policy (D-NOTIF-14); no notification may go to "all administrators" and none may claim emergency services were contacted.' },
  { event: 'tracking privacy stop / unavailable', reason: 'Privacy-stop reasons must not reach customers and must never penalise a driver; no approved wording or recipient (D-NOTIF-15).' },
  { event: 'invoice / earnings / payout (Phase 18)', reason: 'Business logic does not exist yet. Register new EventRule + PurposeDef entries in this file when Phase 18 publishes them.' },
];

export const rulesFor = (eventType: string): EventRule[] => EVENT_RULES.filter((r) => r.eventType === eventType);
export const registeredEventTypes = (): string[] => [...new Set(EVENT_RULES.map((r) => r.eventType))];
export const purposeDef = (purpose: string): PurposeDef | undefined => PURPOSES[purpose];

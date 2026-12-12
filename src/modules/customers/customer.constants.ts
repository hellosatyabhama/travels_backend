/** Business limits for the customer domain. Each is a documented product default, not a legal requirement. */
export const CUSTOMER_LIMITS = {
  /** Saved addresses per customer. Bounds list size and abuse; raise through configuration if the product needs more. */
  maxAddresses: 20,
  /** Emergency contacts per customer. */
  maxEmergencyContacts: 5,
  /** Profile picture upload: bytes, pixels per side and total pixels (decompression-bomb guard for clients that decode it). */
  profilePicture: { maxBytes: 5 * 1024 * 1024, minSide: 32, maxSide: 4096, maxPixels: 16_000_000, maxConcurrent: 2, maxQueued: 8, jpegQuality: 85 },
  /** A date of birth older than this is rejected as a data-entry error. */
  maxAgeYears: 120,
} as const;

/** Document types a customer must accept as a contract/policy (acceptance is immutable and cannot be "withdrawn"). */
export const MANDATORY_DOC_TYPES = ['terms_and_conditions', 'privacy_policy', 'cancellation_refund_policy'] as const;
/** Document types that are optional consents and can be granted and withdrawn. */
export const OPTIONAL_CONSENT_DOC_TYPES = ['marketing_consent', 'location_consent'] as const;

export type CustomerStatusAction = 'active' | 'suspended' | 'disabled';
export const STATUS_TO_PROFILE_STATUS: Record<CustomerStatusAction, 'active' | 'restricted' | 'closed'> = {
  active: 'active',
  suspended: 'restricted',
  disabled: 'closed',
};
/** Allowed administrative account-status transitions (from users.status). */
export const ADMIN_TRANSITIONS: Record<string, CustomerStatusAction[]> = {
  active: ['suspended', 'disabled'],
  suspended: ['active', 'disabled'],
  disabled: ['active'],
};

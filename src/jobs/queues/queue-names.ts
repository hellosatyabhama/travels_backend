export const QueueNames = {
  OUTBOX: 'outbox-events',
  NOTIFICATIONS: 'notifications',
  BOOKING_EXPIRY: 'booking-expiry',
  PAYMENT_RECONCILIATION: 'payment-reconciliation',
  REFUNDS: 'refunds',
  INVOICES: 'invoice-generation',
  DOCUMENTS: 'document-processing',
  ASSIGNMENTS: 'driver-assignments',
  PAYOUTS: 'payouts',
  MAINTENANCE: 'maintenance',
} as const;
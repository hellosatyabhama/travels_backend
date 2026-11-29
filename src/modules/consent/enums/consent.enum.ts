// @generated-by db-gen — do not edit by hand
export const LegalDocumentDocType = {
  TERMS_AND_CONDITIONS: 'terms_and_conditions',
  PRIVACY_POLICY: 'privacy_policy',
  CANCELLATION_REFUND_POLICY: 'cancellation_refund_policy',
  MARKETING_CONSENT: 'marketing_consent',
  LOCATION_CONSENT: 'location_consent',
  DRIVER_AGREEMENT: 'driver_agreement',
} as const;
export type LegalDocumentDocType = (typeof LegalDocumentDocType)[keyof typeof LegalDocumentDocType];

export const LegalDocumentStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  RETIRED: 'retired',
} as const;
export type LegalDocumentStatus = (typeof LegalDocumentStatus)[keyof typeof LegalDocumentStatus];

export const ConsentRecordAction = {
  GRANTED: 'granted',
  WITHDRAWN: 'withdrawn',
} as const;
export type ConsentRecordAction = (typeof ConsentRecordAction)[keyof typeof ConsentRecordAction];

export const ConsentRecordSource = {
  APP: 'app',
  WEB: 'web',
  ADMIN: 'admin',
  IMPORT: 'import',
} as const;
export type ConsentRecordSource = (typeof ConsentRecordSource)[keyof typeof ConsentRecordSource];

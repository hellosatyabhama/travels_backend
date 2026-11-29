// @generated-by db-gen — do not edit by hand
export const StoredFileStorageProvider = {
  LOCAL: 'local',
  S3: 's3',
} as const;
export type StoredFileStorageProvider = (typeof StoredFileStorageProvider)[keyof typeof StoredFileStorageProvider];

export const StoredFileCategory = {
  VEHICLE_DOCUMENT: 'vehicle_document',
  DRIVER_DOCUMENT: 'driver_document',
  PARTNER_DOCUMENT: 'partner_document',
  SUPPORT_ATTACHMENT: 'support_attachment',
  TRIP_RECEIPT: 'trip_receipt',
  INVOICE_PDF: 'invoice_pdf',
  PROFILE_PHOTO: 'profile_photo',
  VEHICLE_PHOTO: 'vehicle_photo',
  ENQUIRY_ATTACHMENT: 'enquiry_attachment',
  CMS_ASSET: 'cms_asset',
  OTHER: 'other',
} as const;
export type StoredFileCategory = (typeof StoredFileCategory)[keyof typeof StoredFileCategory];

export const StoredFileVerificationStatus = {
  UNVERIFIED: 'unverified',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
} as const;
export type StoredFileVerificationStatus = (typeof StoredFileVerificationStatus)[keyof typeof StoredFileVerificationStatus];

export const StoredFileScanStatus = {
  PENDING: 'pending',
  CLEAN: 'clean',
  INFECTED: 'infected',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const;
export type StoredFileScanStatus = (typeof StoredFileScanStatus)[keyof typeof StoredFileScanStatus];

export const FileAccessRecordAccessType = {
  UPLOAD: 'upload',
  DOWNLOAD: 'download',
  VIEW: 'view',
  DELETE: 'delete',
  SIGNED_URL_ISSUED: 'signed_url_issued',
} as const;
export type FileAccessRecordAccessType = (typeof FileAccessRecordAccessType)[keyof typeof FileAccessRecordAccessType];

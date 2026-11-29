// @generated-by db-gen — do not edit by hand
export const EnquirySource = {
  WEBSITE: 'website',
  APP: 'app',
  PHONE: 'phone',
  WALK_IN: 'walk_in',
} as const;
export type EnquirySource = (typeof EnquirySource)[keyof typeof EnquirySource];

export const EnquiryStatus = {
  NEW: 'new',
  CONTACTED: 'contacted',
  QUOTED: 'quoted',
  CONVERTED: 'converted',
  CLOSED: 'closed',
  SPAM: 'spam',
} as const;
export type EnquiryStatus = (typeof EnquiryStatus)[keyof typeof EnquiryStatus];

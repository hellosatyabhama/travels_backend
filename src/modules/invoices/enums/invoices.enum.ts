// @generated-by db-gen — do not edit by hand
export const InvoiceInvoiceType = {
  INVOICE: 'invoice',
  RECEIPT: 'receipt',
  PROFORMA: 'proforma',
} as const;
export type InvoiceInvoiceType = (typeof InvoiceInvoiceType)[keyof typeof InvoiceInvoiceType];

export const InvoiceStatus = {
  DRAFT: 'draft',
  ISSUED: 'issued',
  CANCELLED: 'cancelled',
} as const;
export type InvoiceStatus = (typeof InvoiceStatus)[keyof typeof InvoiceStatus];

export const InvoiceTaxComponentTaxType = {
  CGST: 'cgst',
  SGST: 'sgst',
  IGST: 'igst',
  CESS: 'cess',
  TCS: 'tcs',
  OTHER: 'other',
} as const;
export type InvoiceTaxComponentTaxType = (typeof InvoiceTaxComponentTaxType)[keyof typeof InvoiceTaxComponentTaxType];

export const CreditNoteStatus = {
  DRAFT: 'draft',
  ISSUED: 'issued',
} as const;
export type CreditNoteStatus = (typeof CreditNoteStatus)[keyof typeof CreditNoteStatus];

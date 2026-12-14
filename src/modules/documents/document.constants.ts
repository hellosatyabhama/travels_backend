/** Fixed rules of the document engine. Tunable limits come from configuration (see DocumentConfig). */
export const DOCUMENT_STORAGE_CATEGORY = 'documents' as const;

export type DocumentOwnerKind = 'partner' | 'vehicle' | 'driver';

/** Maps an owner kind to its (existing) document table, owner column, stored_files category and document_types.owner_type. */
export const DOCUMENT_OWNERS: Record<DocumentOwnerKind, { table: string; ownerColumn: string; ownerTable: string; fileCategory: string; typeOwner: string; aggregate: string }> = {
  partner: { table: 'fleet_partner_documents', ownerColumn: 'partner_id', ownerTable: 'fleet_partners', fileCategory: 'partner_document', typeOwner: 'fleet_partner', aggregate: 'partner_document' },
  vehicle: { table: 'vehicle_documents', ownerColumn: 'vehicle_id', ownerTable: 'vehicles', fileCategory: 'vehicle_document', typeOwner: 'vehicle', aggregate: 'vehicle_document' },
  driver: { table: 'driver_documents', ownerColumn: 'driver_id', ownerTable: 'driver_profiles', fileCategory: 'driver_document', typeOwner: 'driver', aggregate: 'driver_document' },
};

export const DOCUMENT_EVENTS = {
  submitted: 'fleet.document.submitted',
  scanRequested: 'fleet.document.scan_requested',
  scanCompleted: 'fleet.document.scan_completed',
  reviewStarted: 'fleet.document.review_started',
  approved: 'fleet.document.approved',
  rejected: 'fleet.document.rejected',
} as const;

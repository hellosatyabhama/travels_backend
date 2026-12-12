export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

export const StorageCategories = [
  'customers',
  'drivers',
  'vehicles',
  'documents',
  'invoices',
  'receipts',
  'support',
  'temporary',
] as const;

export type StorageCategory =
  (typeof StorageCategories)[number];

export interface StoreFileInput {
  category: StorageCategory;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}

export interface StoredFile {
  key: string;
  originalName: string;
  mimeType: string;
  size: number;
  checksum: string;
}

export interface StorageObjectInfo {
  key: string;
  size: number;
  modifiedAt: Date;
}

export interface StorageListPage {
  items: StorageObjectInfo[];
  /** Pass back as `cursor` for the next page; null when the category is exhausted. */
  nextCursor: string | null;
}

export interface StorageProvider {
  store(input: StoreFileInput): Promise<StoredFile>;
  read(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Lists objects of ONE category in key order (keyset pagination). Maintenance use only (orphan detection). */
  list(category: StorageCategory, opts: { cursor?: string | null; limit: number }): Promise<StorageListPage>;
}
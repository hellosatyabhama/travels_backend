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

export interface StorageProvider {
  store(input: StoreFileInput): Promise<StoredFile>;
  read(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}
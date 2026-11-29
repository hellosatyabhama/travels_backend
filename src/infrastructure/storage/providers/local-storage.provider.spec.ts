import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalStorageProvider } from './local-storage.provider';

describe('LocalStorageProvider', () => {
  let root: string;
  let storage: LocalStorageProvider;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sb-storage-'));

    storage = new LocalStorageProvider(
      new ConfigService({
        STORAGE_PATH: root,
        MAX_FILE_SIZE: 1024,
      }),
    );

    await storage.onModuleInit();
  });

  afterEach(async () => {
    await rm(root, {
      recursive: true,
      force: true,
    });
  });

  it('stores, reads and deletes a file', async () => {
    const buffer = Buffer.from('%PDF-1.7 test');

    const result = await storage.store({
      category: 'documents',
      originalName: 'sample.pdf',
      mimeType: 'application/pdf',
      buffer,
    });

    expect(result.checksum).toHaveLength(64);
    expect(await storage.exists(result.key)).toBe(true);
    expect(await storage.read(result.key)).toEqual(buffer);

    await storage.delete(result.key);

    expect(await storage.exists(result.key)).toBe(false);
  });

  it('rejects path traversal', async () => {
    await expect(
      storage.read('../../.env'),
    ).rejects.toThrow();
  });

  it('rejects invalid file signatures', async () => {
    await expect(
      storage.store({
        category: 'documents',
        originalName: 'sample.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('invalid'),
      }),
    ).rejects.toThrow();
  });

  it('rejects oversized files', async () => {
    await expect(
      storage.store({
        category: 'documents',
        originalName: 'sample.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.alloc(2048),
      }),
    ).rejects.toThrow();
  });

  it('rejects unsupported extensions', async () => {
    await expect(
      storage.store({
        category: 'documents',
        originalName: 'sample.exe',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('test'),
      }),
    ).rejects.toThrow();
  });

  it('rejects mismatched MIME types', async () => {
    await expect(
      storage.store({
        category: 'documents',
        originalName: 'sample.pdf',
        mimeType: 'image/png',
        buffer: Buffer.from('%PDF-1.7 test'),
      }),
    ).rejects.toThrow();
  });
});
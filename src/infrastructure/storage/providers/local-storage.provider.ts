import {
  Injectable,
  BadRequestException,
  PayloadTooLargeException,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  mkdir,
  writeFile,
  readFile,
  unlink,
  stat,
  lstat,
  realpath,
  readdir,
} from 'node:fs/promises';
import {
  resolve,
  extname,
  basename,
  dirname,
} from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import {
  StorageProvider,
  StorageCategories,
  StoreFileInput,
  StoredFile,
  StorageCategory,
  StorageListPage,
} from '../interfaces/storage-provider.interface';

@Injectable()
export class LocalStorageProvider
  implements StorageProvider, OnModuleInit
{
  private readonly root: string;
  private readonly maxSize: number;

  private readonly allowedTypes: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
  };

  constructor(config: ConfigService) {
    this.root = resolve(
      config.get<string>('STORAGE_PATH', './storage'),
    );

    this.maxSize = config.get<number>(
      'MAX_FILE_SIZE',
      10485760,
    );
  }

  async onModuleInit(): Promise<void> {
    await mkdir(this.root, {
      recursive: true,
      mode: 0o700,
    });

    for (const category of StorageCategories) {
      await mkdir(resolve(this.root, category), {
        recursive: true,
        mode: 0o700,
      });
    }
  }

  async store(input: StoreFileInput): Promise<StoredFile> {
    if (!StorageCategories.includes(input.category)) {
      throw new BadRequestException('Invalid storage category');
    }

    if (!Buffer.isBuffer(input.buffer) || !input.buffer.length) {
      throw new BadRequestException('Empty file');
    }

    if (input.buffer.length > this.maxSize) {
      throw new PayloadTooLargeException('File size exceeds limit');
    }

    const originalName = basename(
      input.originalName.replace(/\\/g, '/'),
    );

    const extension = extname(originalName).toLowerCase();

    if (
      !this.allowedTypes[extension] ||
      this.allowedTypes[extension] !== input.mimeType
    ) {
      throw new BadRequestException('Unsupported file type');
    }

    if (!this.validSignature(input.buffer, input.mimeType)) {
      throw new BadRequestException('Invalid file signature');
    }

    const key = `${input.category}/${randomUUID()}${extension}`;
    const path = await this.safePath(key);

    await writeFile(path, input.buffer, {
      flag: 'wx',
      mode: 0o600,
    });

    return {
      key,
      originalName,
      mimeType: input.mimeType,
      size: input.buffer.length,
      checksum: createHash('sha256')
        .update(input.buffer)
        .digest('hex'),
    };
  }

  async read(key: string): Promise<Buffer> {
    const path = await this.safePath(key);

    try {
      return await readFile(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException('File not found');
      }
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    const path = await this.safePath(key);

    try {
      return (await stat(path)).isFile();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    const path = await this.safePath(key);

    try {
      await unlink(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }

  async list(
    category: StorageCategory,
    opts: { cursor?: string | null; limit: number },
  ): Promise<StorageListPage> {
    if (!StorageCategories.includes(category)) {
      throw new BadRequestException('Invalid storage category');
    }

    const dir = resolve(this.root, category);
    const names = (await readdir(dir))
      .filter((n) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|jpeg|png)$/i.test(n),
      )
      .sort();
    const after = opts.cursor
      ? names.findIndex((n) => `${category}/${n}` > opts.cursor!)
      : 0;
    const slice = after < 0 ? [] : names.slice(after, after + opts.limit);
    const items: StorageListPage['items'] = [];

    for (const name of slice) {
      try {
        const info = await lstat(resolve(dir, name));
        if (info.isFile() && !info.isSymbolicLink()) {
          items.push({
            key: `${category}/${name}`,
            size: info.size,
            modifiedAt: info.mtime,
          });
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw error;
        }
      }
    }

    const last = slice.length ? `${category}/${slice[slice.length - 1]}` : null;
    const more = after >= 0 && after + opts.limit < names.length;
    return { items, nextCursor: more ? last : null };
  }

  private async safePath(key: string): Promise<string> {
    const parts = key.split('/');

    if (
      parts.length !== 2 ||
      !StorageCategories.includes(
        parts[0] as (typeof StorageCategories)[number],
      ) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|jpeg|png)$/i.test(parts[1])
    ) {
      throw new BadRequestException('Invalid storage key');
    }

    const path = resolve(this.root, parts[0], parts[1]);
    const root = await realpath(this.root);
    const parent = await realpath(dirname(path));

    if (parent !== resolve(root, parts[0])) {
      throw new BadRequestException('Invalid storage location');
    }

    try {
      const info = await lstat(path);

      if (info.isSymbolicLink() || !info.isFile()) {
        throw new BadRequestException('Invalid storage file');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }

    return path;
  }

  private validSignature(
    buffer: Buffer,
    mimeType: string,
  ): boolean {
    if (mimeType === 'application/pdf') {
      return buffer.subarray(0, 5).toString() === '%PDF-';
    }

    if (mimeType === 'image/jpeg') {
      return buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff;
    }

    if (mimeType === 'image/png') {
      return buffer.subarray(0, 8).equals(
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
    }

    return false;
  }
}
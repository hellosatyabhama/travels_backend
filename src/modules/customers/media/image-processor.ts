import { Injectable, Logger, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import sharp from 'sharp';
import { sanitizeProfileImage } from './image-validator';
import type { CleanImage, ImageLimits } from './image-validator';

export interface ProcessorLimits extends ImageLimits {
  /** Images decoded at the same time (each can hold up to maxPixels * 4 bytes of raw pixels). */
  maxConcurrent: number;
  /** Uploads allowed to wait for a free slot before the API answers 503. */
  maxQueued: number;
  jpegQuality: number;
}

function bad(message: string, code = 'INVALID_IMAGE'): never {
  throw new UnprocessableEntityException({ message, code });
}

/**
 * Decodes, validates and RE-ENCODES an untrusted profile picture with libvips (sharp). Only the re-encoded bytes are ever
 * stored; the original upload is discarded.
 *
 * Defence in depth:
 *  1. cheap structural gate (signature/MIME/extension agreement, JPEG/PNG structure, PNG CRC + bounded inflate, header
 *     dimensions) rejects garbage and bombs before the decoder is invoked;
 *  2. libvips decodes every pixel with failOn='warning' (truncated or corrupt data fails), limitInputPixels = our pixel cap,
 *     single frame, sequential read;
 *  3. EXIF orientation is applied, then ALL metadata (EXIF/GPS, XMP, IPTC, ICC, comments) is dropped by the encoder
 *     (pixels are converted to sRGB);
 *  4. the output is validated again (format, dimensions, no metadata, decodes completely, size cap) before it is returned.
 * Concurrency is bounded by a semaphore with a bounded queue; excess load gets 503 instead of exhausting memory.
 *
 * Re-encoding is NOT malware scanning. scan_status stays 'skipped'; a scanner decision is required before document
 * uploads (driver/vehicle documents) are production-ready.
 */
@Injectable()
export class ProfileImageProcessor {
  private readonly logger = new Logger(ProfileImageProcessor.name);
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor() {
    sharp.cache(false); // no libvips operation cache: bounded memory, nothing retained between uploads
    sharp.concurrency(1); // one libvips worker thread per pipeline; parallelism comes from our own bounded concurrency
  }

  async process(buf: Buffer, declaredMime: string | undefined, filename: string | undefined, limits: ProcessorLimits): Promise<CleanImage> {
    const pre = sanitizeProfileImage(buf, declaredMime, filename, limits); // throws the precise 4xx for hostile input
    const release = await this.acquire(limits);
    try {
      return await this.reencode(buf, pre.ext, limits);
    } finally {
      release();
    }
  }

  private async reencode(input: Buffer, ext: 'jpg' | 'png', limits: ProcessorLimits): Promise<CleanImage> {
    let out: { data: Buffer; info: sharp.OutputInfo };
    try {
      const decoder = sharp(input, { failOn: 'warning', limitInputPixels: limits.maxPixels, sequentialRead: true, animated: false, pages: 1 });
      const meta = await decoder.metadata();
      if (meta.format !== (ext === 'png' ? 'png' : 'jpeg')) bad('The file content does not match its type', 'MIME_MISMATCH');
      if (!meta.width || !meta.height) bad('The image has no readable size');
      this.assertSize(meta.width, meta.height, limits);
      const pipeline = decoder.rotate(); // honour EXIF orientation; the tag itself is not written back
      out = await (ext === 'png' ? pipeline.png({ compressionLevel: 9, adaptiveFiltering: true }) : pipeline.jpeg({ quality: limits.jpegQuality, progressive: false, mozjpeg: false })).toBuffer({ resolveWithObject: true });
    } catch (e) {
      if (e instanceof UnprocessableEntityException) throw e;
      // libvips messages can echo internal details; log the class only.
      this.logger.warn(`profile image rejected by decoder (${(e as Error).name})`);
      return bad('The image is corrupt, truncated or not a supported JPEG/PNG');
    }
    if (out.data.length > limits.maxBytes) bad(`The processed image exceeds ${limits.maxBytes} bytes`, 'IMAGE_TOO_LARGE');
    await this.verifyOutput(out.data, ext, out.info, limits);
    return { mime: ext === 'png' ? 'image/png' : 'image/jpeg', ext, width: out.info.width, height: out.info.height, data: out.data };
  }

  /** The sanitised bytes must themselves be a complete, metadata-free image of the expected type and size. */
  private async verifyOutput(data: Buffer, ext: 'jpg' | 'png', info: sharp.OutputInfo, limits: ProcessorLimits): Promise<void> {
    try {
      const probe = sharp(data, { failOn: 'warning', limitInputPixels: limits.maxPixels, sequentialRead: true });
      const meta = await probe.metadata();
      const clean = meta.format === (ext === 'png' ? 'png' : 'jpeg') && meta.width === info.width && meta.height === info.height
        && !meta.exif && !meta.icc && !meta.xmp && !meta.iptc && !meta.tifftagPhotoshop && (!meta.orientation || meta.orientation === 1) && (meta.pages ?? 1) === 1;
      if (!clean) throw new Error('sanitised output failed validation');
      this.assertSize(meta.width!, meta.height!, limits);
      await probe.stats(); // forces a full decode of the output
    } catch (e) {
      this.logger.error(`sanitised profile image failed output validation (${(e as Error).message})`);
      bad('The image could not be processed safely');
    }
  }

  private assertSize(w: number, h: number, l: ProcessorLimits): void {
    if (w < l.minSide || h < l.minSide) bad(`Image must be at least ${l.minSide}x${l.minSide} pixels`, 'IMAGE_TOO_SMALL');
    if (w > l.maxSide || h > l.maxSide || w * h > l.maxPixels) bad(`Image dimensions exceed ${l.maxSide}px per side or ${l.maxPixels} pixels`, 'IMAGE_TOO_LARGE');
  }

  private async acquire(l: ProcessorLimits): Promise<() => void> {
    if (this.active >= l.maxConcurrent) {
      if (this.waiting.length >= l.maxQueued) throw new ServiceUnavailableException({ message: 'Image processing is busy. Try again shortly.', code: 'IMAGE_PROCESSOR_BUSY' });
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active++;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next) next(); // hand the slot over directly
      else this.active--;
    };
  }

  /** Test/monitoring hook. */
  stats(): { active: number; queued: number } {
    return { active: this.active, queued: this.waiting.length };
  }
}

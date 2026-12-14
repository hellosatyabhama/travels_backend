import { createHash } from 'node:crypto';
import { BadRequestException, Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import sharp from 'sharp';
import { sanitizeProfileImage } from '../../customers/media/image-validator';
import { DocumentConfig } from '../document.config';
import { BoundedGate } from './bounded-gate';

export interface DocumentFileInput { buffer: Buffer; filename?: string; mimetype?: string }
export interface InspectedDocument {
  kind: 'pdf' | 'image';
  mime: 'application/pdf' | 'image/jpeg' | 'image/png';
  ext: 'pdf' | 'jpg' | 'png';
  size: number;
  sha256: string;
  /** Display name only: sanitised, never used to build a path. */
  displayName: string;
  width?: number;
  height?: number;
}

const bad = (message: string, code: string): never => { throw new UnprocessableEntityException({ message, code }); };

const DANGEROUS_PART = /^(php\d?|phtml|phar|jsp|jspx|asp|aspx|exe|dll|bat|cmd|com|scr|msi|sh|bash|js|mjs|cjs|html?|svg|xml|py|pl|rb|cgi|jar|apk|ps1|vbs|swf|lnk|hta)$/i;
const MIME_BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' } as const;

/**
 * PDF "active content" markers. This is a HEURISTIC over the raw bytes, not a PDF parser: names written with #xx escapes,
 * object streams or other obfuscation can hide them. It reduces exposure to the obvious cases and is defence in depth only;
 * the malware scanner and the fact that files are only ever served as attachments are the real controls.
 */
const PDF_ACTIVE = /\/(JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|RichMedia|XFA|OpenAction|AA|GoToR|GoToE|SubmitForm|ImportData)\b/;

/** File type gate for fleet/vehicle/driver documents. Evidence is stored byte-for-byte: nothing is re-encoded or stripped. */
@Injectable()
export class DocumentFileValidator {
  private readonly logger = new Logger(DocumentFileValidator.name);
  private readonly gate = new BoundedGate('DOCUMENT_PROCESSOR_BUSY');
  constructor(private readonly cfg: DocumentConfig) { sharp.cache(false); sharp.concurrency(1); }

  async inspect(file: DocumentFileInput): Promise<InspectedDocument> {
    const buf = file.buffer;
    if (!Buffer.isBuffer(buf) || buf.length === 0) throw new BadRequestException({ message: 'The file is empty', code: 'FILE_EMPTY' });
    if (buf.length > this.cfg.maxBytes) throw new UnprocessableEntityException({ message: `The file exceeds ${this.cfg.maxBytes} bytes`, code: 'FILE_TOO_LARGE' });
    const { ext, displayName } = this.checkName(file.filename);
    const mime = MIME_BY_EXT[ext];
    // Declared type, extension and content must agree; none is trusted alone.
    if (!file.mimetype || file.mimetype.toLowerCase().split(';')[0].trim() !== mime) bad('The declared content type does not match the file extension', 'MIME_MISMATCH');
    const sha256 = createHash('sha256').update(buf).digest('hex');
    if (ext === 'pdf') {
      this.checkPdf(buf);
      return { kind: 'pdf', mime: 'application/pdf', ext: 'pdf', size: buf.length, sha256, displayName };
    }
    const dims = await this.checkImage(buf, ext === 'png' ? 'png' : 'jpg', file.filename!);
    return { kind: 'image', mime: ext === 'png' ? 'image/png' : 'image/jpeg', ext: ext === 'png' ? 'png' : 'jpg', size: buf.length, sha256, displayName, ...dims };
  }

  private checkName(name: string | undefined): { ext: 'pdf' | 'jpg' | 'jpeg' | 'png'; displayName: string } {
    if (!name || name.length > 255) bad('A file name of at most 255 characters is required', 'INVALID_FILENAME');
    // eslint-disable-next-line no-control-regex
    if (/[\\/\u0000-\u001f\u007f]/.test(name!) || name!.includes('..') || /^[.\s]|[.\s]$/.test(name!)) bad('The file name is not allowed', 'INVALID_FILENAME');
    const parts = name!.toLowerCase().split('.');
    const ext = parts[parts.length - 1];
    if (parts.length < 2 || !(ext in MIME_BY_EXT)) bad('Only .pdf, .jpg, .jpeg and .png files are accepted', 'INVALID_EXTENSION');
    if (parts.slice(1, -1).some((p) => DANGEROUS_PART.test(p))) bad('The file name is not allowed', 'INVALID_FILENAME');
    const base = name!.slice(0, name!.lastIndexOf('.')).replace(/[^A-Za-z0-9 ._-]/g, '_').slice(0, 100) || 'document';
    return { ext: ext as 'pdf' | 'jpg' | 'jpeg' | 'png', displayName: `${base}.${ext === 'jpeg' ? 'jpg' : ext}` };
  }

  private checkPdf(buf: Buffer): void {
    if (buf.length < 20 || buf.subarray(0, 5).toString('latin1') !== '%PDF-' || !/^%PDF-[12]\.\d/.test(buf.subarray(0, 9).toString('latin1'))) bad('The file is not a valid PDF', 'INVALID_SIGNATURE');
    const tail = buf.subarray(Math.max(0, buf.length - 2048)).toString('latin1');
    if (!tail.includes('%%EOF')) bad('The PDF is truncated or incomplete', 'PDF_TRUNCATED');
    // Compressed/binary stream bodies are removed first: random bytes inside them would otherwise produce false matches.
    const text = buf.toString('latin1').replace(/stream\r?\n[\s\S]*?endstream/g, 'stream endstream');
    if (/\/Encrypt\b/.test(text)) bad('Encrypted PDFs cannot be scanned and are not accepted', 'PDF_ENCRYPTED');
    if (PDF_ACTIVE.test(text)) bad('PDFs containing scripts, launch actions or embedded files are not accepted', 'PDF_ACTIVE_CONTENT');
  }

  /** Validates (never rewrites) a JPEG/PNG: structure gate shared with Phase 10, then a full libvips decode. */
  private async checkImage(buf: Buffer, ext: 'jpg' | 'png', filename: string): Promise<{ width: number; height: number }> {
    const lim = this.cfg.image;
    const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
    const pre = sanitizeProfileImage(buf, mime, filename, { maxBytes: lim.maxBytes, minSide: lim.minSide, maxSide: lim.maxSide, maxPixels: lim.maxPixels }); // output discarded
    const release = await this.gate.acquire(lim.maxConcurrent, lim.maxQueued);
    try {
      const probe = sharp(buf, { failOn: 'warning', limitInputPixels: lim.maxPixels, sequentialRead: true, animated: false, pages: 1 });
      const meta = await probe.metadata();
      if (meta.format !== (ext === 'png' ? 'png' : 'jpeg')) bad('The file content does not match its type', 'MIME_MISMATCH');
      await probe.stats(); // forces a complete decode: corrupt or truncated pixel data fails here
    } catch (e) {
      if (e instanceof UnprocessableEntityException) throw e;
      this.logger.warn(`document image rejected by decoder (${(e as Error).name})`);
      return bad('The image is corrupt, truncated or not a supported JPEG/PNG', 'INVALID_IMAGE');
    } finally {
      release();
    }
    return { width: pre.width, height: pre.height };
  }

  stats() { return this.gate.stats(); }
}

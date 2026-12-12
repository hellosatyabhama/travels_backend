import { crc32, inflateSync } from 'node:zlib';
import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';

export interface ImageLimits { maxBytes: number; minSide: number; maxSide: number; maxPixels: number }
export interface CleanImage { mime: 'image/jpeg' | 'image/png'; ext: 'jpg' | 'png'; width: number; height: number; data: Buffer }

function bad(message: string, code = 'INVALID_IMAGE'): never {
  throw new UnprocessableEntityException({ message, code });
}

const DANGEROUS_PART = /^(php\d?|phtml|phar|jsp|jspx|asp|aspx|exe|dll|bat|cmd|com|scr|msi|sh|bash|js|mjs|cjs|html?|svg|xml|py|pl|rb|cgi|jar|apk|ps1|vbs|swf)$/i;

/**
 * The client filename is never stored or used for a path. It is still validated so a hostile name is rejected loudly
 * instead of being silently normalised: path separators, NUL/control characters, traversal, absurd length and
 * executable/script "double extensions" such as shell.php.jpg.
 */
export function assertSafeFilename(name: string | undefined): 'jpg' | 'png' {
  if (!name || name.length > 255) bad('A file name of at most 255 characters is required', 'INVALID_FILENAME');
  // eslint-disable-next-line no-control-regex
  if (/[\\/\u0000-\u001f\u007f]/.test(name) || name.includes('..') || /^[.\s]|[.\s]$/.test(name)) bad('The file name is not allowed', 'INVALID_FILENAME');
  const parts = name.toLowerCase().split('.');
  if (parts.length < 2) bad('The file must have a .jpg, .jpeg or .png extension', 'INVALID_EXTENSION');
  const ext = parts[parts.length - 1];
  if (!['jpg', 'jpeg', 'png'].includes(ext)) bad('Only .jpg, .jpeg and .png files are accepted', 'INVALID_EXTENSION');
  if (parts.slice(1, -1).some((p) => DANGEROUS_PART.test(p))) bad('The file name is not allowed', 'INVALID_FILENAME');
  return ext === 'png' ? 'png' : 'jpg';
}

function assertDimensions(w: number, h: number, l: ImageLimits): void {
  if (w < l.minSide || h < l.minSide) bad(`Image must be at least ${l.minSide}x${l.minSide} pixels`, 'IMAGE_TOO_SMALL');
  if (w > l.maxSide || h > l.maxSide || w * h > l.maxPixels) bad(`Image dimensions exceed ${l.maxSide}px per side or ${l.maxPixels} pixels`, 'IMAGE_TOO_LARGE');
}

// ───────────── JPEG ─────────────
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/**
 * Walks the marker stream, validates its structure, reads the frame size and rebuilds the file WITHOUT APPn (EXIF with
 * GPS, XMP, ICC, vendor data) and COM segments. Entropy-coded data is copied untouched, so the picture is not re-encoded.
 */
function cleanJpeg(buf: Buffer, l: ImageLimits): CleanImage {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) bad('The file is not a valid JPEG', 'INVALID_SIGNATURE');
  const out: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let i = 2; let width = 0; let height = 0; let sawSos = false; let ended = false;
  while (i < buf.length) {
    if (buf[i] !== 0xff) bad('The JPEG structure is corrupt');
    while (buf[i] === 0xff && i < buf.length) i++; // fill bytes
    const marker = buf[i++];
    if (marker === 0xd9) { ended = true; out.push(Buffer.from([0xff, 0xd9])); i = buf.length; break; }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue; // standalone markers
    if (i + 2 > buf.length) bad('The JPEG is truncated');
    const len = buf.readUInt16BE(i);
    if (len < 2 || i + len > buf.length) bad('The JPEG is truncated');
    const segment = buf.subarray(i - 2, i + len);
    if (SOF.has(marker)) {
      if (len < 8) bad('The JPEG frame header is corrupt');
      const precision = buf[i + 2]; height = buf.readUInt16BE(i + 3); width = buf.readUInt16BE(i + 5); const comps = buf[i + 7];
      if (precision !== 8 || !width || !height || ![1, 3, 4].includes(comps)) bad('Unsupported or corrupt JPEG frame');
      assertDimensions(width, height, l);
      out.push(segment);
    } else if (marker >= 0xe1 && marker <= 0xef) { /* strip APP1..APP15: EXIF/GPS, XMP, ICC, vendor data */ }
    else if (marker === 0xfe) { /* strip comments */ }
    else if (marker === 0xda) {
      if (!width) bad('The JPEG has image data before its frame header');
      sawSos = true; out.push(segment);
      i += len;
      const start = i;
      while (i < buf.length) { // entropy-coded data: ends at a marker that is neither a stuffed 0xFF00 nor a restart marker
        if (buf[i] === 0xff && buf[i + 1] !== 0x00 && !(buf[i + 1] >= 0xd0 && buf[i + 1] <= 0xd7) && buf[i + 1] !== 0xff) break;
        i++;
      }
      out.push(buf.subarray(start, i));
      continue;
    } else out.push(segment);
    i += len;
  }
  if (!ended || !sawSos || !width) bad('The JPEG is incomplete');
  return { mime: 'image/jpeg', ext: 'jpg', width, height, data: Buffer.concat(out) };
}

// ───────────── PNG ─────────────
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Kept chunks. Everything else (eXIf, tEXt/zTXt/iTXt, tIME, iCCP, APNG animation chunks ...) is dropped. */
const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'IDAT', 'IEND']);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function cleanPng(buf: Buffer, l: ImageLimits): CleanImage {
  if (buf.length < 45 || !buf.subarray(0, 8).equals(PNG_SIG)) bad('The file is not a valid PNG', 'INVALID_SIGNATURE');
  const out: Buffer[] = [PNG_SIG]; const idat: Buffer[] = [];
  let i = 8; let width = 0; let height = 0; let bitDepth = 0; let colorType = 0; let interlace = 0; let first = true; let ended = false; let idatDone = false;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    if (len > 0x7fffffff || i + 12 + len > buf.length) bad('The PNG is truncated');
    const body = buf.subarray(i + 8, i + 8 + len);
    if (crc32(buf.subarray(i + 4, i + 8 + len)) !== buf.readUInt32BE(i + 8 + len)) bad('The PNG failed its integrity check (CRC)');
    if (first && type !== 'IHDR') bad('The PNG structure is corrupt');
    if (type === 'IHDR') {
      if (!first || len !== 13) bad('The PNG header is corrupt');
      width = body.readUInt32BE(0); height = body.readUInt32BE(4); bitDepth = body[8]; colorType = body[9]; interlace = body[12];
      if (!CHANNELS[colorType] || ![1, 2, 4, 8, 16].includes(bitDepth) || body[10] !== 0 || body[11] !== 0 || interlace > 1) bad('Unsupported or corrupt PNG header');
      assertDimensions(width, height, l);
    }
    first = false;
    if (type === 'IDAT') { if (idatDone) bad('The PNG structure is corrupt'); idat.push(body); } else if (idat.length) idatDone = true;
    if (KEEP.has(type)) out.push(buf.subarray(i, i + 12 + len));
    i += 12 + len;
    if (type === 'IEND') { ended = true; break; }
  }
  if (!ended || !idat.length) bad('The PNG is incomplete');
  if (i !== buf.length) bad('The PNG has unexpected trailing data');
  // Real decode of the pixel stream, with a hard output ceiling: this is what stops a decompression bomb. For a
  // non-interlaced image the exact size is known and must match.
  const bitsPerPixel = CHANNELS[colorType] * bitDepth;
  const expected = height * (1 + Math.ceil((width * bitsPerPixel) / 8));
  const ceiling = interlace === 0 ? expected : expected * 2 + 64;
  let raw: Buffer;
  try { raw = inflateSync(Buffer.concat(idat), { maxOutputLength: ceiling }); } catch { return bad('The PNG pixel data is corrupt or exceeds its declared size'); }
  if (interlace === 0 && raw.length !== expected) bad('The PNG pixel data does not match its declared size');
  return { mime: 'image/png', ext: 'png', width, height, data: Buffer.concat(out) };
}

/**
 * Validates and sanitises an uploaded profile picture without any image library: signature, declared type and extension
 * must agree; structure and (for PNG) pixel stream are verified; dimensions are bounded; metadata is removed.
 * JPEG entropy data is structure-checked but not decoded (no JPEG decoder is bundled); the pixel cap bounds the work any
 * client will do when it decodes the file. SVG, GIF, WebP, HEIC and anything else are rejected.
 */
export function sanitizeProfileImage(buf: Buffer, declaredMime: string | undefined, filename: string | undefined, limits: ImageLimits): CleanImage {
  const ext = assertSafeFilename(filename);
  if (!buf.length) bad('The file is empty', 'EMPTY_FILE');
  if (buf.length > limits.maxBytes) throw new BadRequestException({ message: `The file exceeds ${limits.maxBytes} bytes`, code: 'FILE_TOO_LARGE' });
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const isPng = buf.subarray(0, 8).equals(PNG_SIG);
  if (!isJpeg && !isPng) bad('Only JPEG and PNG images are accepted (the file content is neither)', 'INVALID_SIGNATURE');
  const sniffed = isPng ? 'image/png' : 'image/jpeg';
  if ((declaredMime ?? '').toLowerCase() !== sniffed) bad('The declared content type does not match the file content', 'MIME_MISMATCH');
  if ((sniffed === 'image/png') !== (ext === 'png')) bad('The file extension does not match the file content', 'EXTENSION_MISMATCH');
  return isPng ? cleanPng(buf, limits) : cleanJpeg(buf, limits);
}

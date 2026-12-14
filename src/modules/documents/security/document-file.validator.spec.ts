import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { DocumentConfig } from '../document.config';
import { DocumentFileValidator } from './document-file.validator';

const cfg = (over: Record<string, unknown> = {}) => new DocumentConfig(new ConfigService({ DOCUMENT_MAX_FILE_BYTES: 200_000, MAX_FILE_SIZE: 200_000, DOCUMENT_IMAGE_MAX_PIXELS: 1_000_000, DOCUMENT_IMAGE_MAX_SIDE: 2000, ...over }));
const v = (over?: Record<string, unknown>) => new DocumentFileValidator(cfg(over));
const pdf = (body = '') => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n${body}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
const jpeg = (w = 120, h = 120) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 90, b: 200 } } }).jpeg().toBuffer();
const png = (w = 120, h = 120) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 90, b: 200 } } }).png().toBuffer();
const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.response?.code ?? e.name);

describe('DocumentFileValidator', () => {
  it('accepts a PDF, a JPEG and a PNG and computes the SHA-256 of the exact bytes', async () => {
    const p = pdf();
    const r = await v().inspect({ buffer: p, filename: 'Business Registration.pdf', mimetype: 'application/pdf' });
    expect(r).toMatchObject({ kind: 'pdf', mime: 'application/pdf', ext: 'pdf', size: p.length, displayName: 'Business Registration.pdf' });
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await v().inspect({ buffer: await jpeg(), filename: 'rc.JPEG', mimetype: 'image/jpeg' })).toMatchObject({ kind: 'image', mime: 'image/jpeg', ext: 'jpg', width: 120, height: 120, displayName: 'rc.jpg' });
    expect(await v().inspect({ buffer: await png(), filename: 'rc.png', mimetype: 'image/png' })).toMatchObject({ kind: 'image', ext: 'png' });
  });

  it('never trusts one signal alone: extension, declared type and content must agree', async () => {
    expect(await code(v().inspect({ buffer: pdf(), filename: 'a.pdf', mimetype: 'image/png' }))).toBe('MIME_MISMATCH');
    expect(await code(v().inspect({ buffer: pdf(), filename: 'a.pdf' }))).toBe('MIME_MISMATCH');
    expect(await code(v().inspect({ buffer: Buffer.from('MZ\x90\x00 executable'), filename: 'a.pdf', mimetype: 'application/pdf' }))).toBe('INVALID_SIGNATURE');
    expect(await code(v().inspect({ buffer: await png(), filename: 'a.jpg', mimetype: 'image/jpeg' }))).not.toBe('ok'); // PNG bytes under a .jpg name
    expect(await code(v().inspect({ buffer: await jpeg(), filename: 'a.png', mimetype: 'image/png' }))).not.toBe('ok');
  });

  it('rejects unsupported types, hostile and double-extension names, traversal and odd characters', async () => {
    for (const name of ['a.svg', 'a.html', 'a.exe', 'a.docx', 'a.gif', 'a', 'a.pdf.exe']) expect(await code(v().inspect({ buffer: pdf(), filename: name, mimetype: 'application/pdf' }))).toMatch(/INVALID_(EXTENSION|FILENAME)/);
    for (const name of ['../a.pdf', 'dir/a.pdf', 'dir\\a.pdf', 'a.php.pdf', 'a.exe.pdf', 'a\u0000.pdf', '.pdf', ' a.pdf', 'a..pdf', 'x'.repeat(300) + '.pdf']) expect(await code(v().inspect({ buffer: pdf(), filename: name, mimetype: 'application/pdf' }))).toBe('INVALID_FILENAME');
    expect(await code(v().inspect({ buffer: pdf(), filename: undefined, mimetype: 'application/pdf' }))).toBe('INVALID_FILENAME');
    const odd = await v().inspect({ buffer: pdf(), filename: 'my <doc> $1.pdf', mimetype: 'application/pdf' });
    expect(odd.displayName).toBe('my _doc_ _1.pdf'); // display name only, never a path
  });

  it('rejects empty, oversized, truncated and active-content PDFs; random bytes inside streams do not cause false positives', async () => {
    expect(await code(v().inspect({ buffer: Buffer.alloc(0), filename: 'a.pdf', mimetype: 'application/pdf' }))).toBe('FILE_EMPTY');
    expect(await code(v().inspect({ buffer: Buffer.concat([pdf(), Buffer.alloc(300_000)]), filename: 'a.pdf', mimetype: 'application/pdf' }))).toBe('FILE_TOO_LARGE');
    expect(await code(v().inspect({ buffer: pdf().subarray(0, 40), filename: 'a.pdf', mimetype: 'application/pdf' }))).toBe('PDF_TRUNCATED');
    expect(await code(v().inspect({ buffer: Buffer.from('%PDF-9.9 nonsense'), filename: 'a.pdf', mimetype: 'application/pdf' }))).toBe('INVALID_SIGNATURE');
    for (const marker of ['/JavaScript', '/JS (app.alert(1))', '/Launch', '/EmbeddedFile', '/OpenAction', '/AA', '/RichMedia', '/XFA']) {
      expect(await code(v().inspect({ buffer: pdf(`2 0 obj << ${marker} >> endobj`), filename: 'a.pdf', mimetype: 'application/pdf' }))).toBe('PDF_ACTIVE_CONTENT');
    }
    expect(await code(v().inspect({ buffer: pdf('<< /Encrypt 5 0 R >>'), filename: 'a.pdf', mimetype: 'application/pdf' }))).toBe('PDF_ENCRYPTED');
    const withStream = pdf(`3 0 obj << /Length 9 >>\nstream\n/JS /AA /Launch\nendstream\nendobj`); // marker-like bytes in a stream body
    expect(await code(v().inspect({ buffer: withStream, filename: 'a.pdf', mimetype: 'application/pdf' }))).toBe('ok');
  });

  it('rejects corrupt, truncated and oversized-dimension images; validation never rewrites the bytes', async () => {
    const good = await jpeg(200, 200);
    expect(await code(v().inspect({ buffer: good.subarray(0, Math.floor(good.length / 2)), filename: 'a.jpg', mimetype: 'image/jpeg' }))).not.toBe('ok');
    const damaged = Buffer.from(good); for (let i = Math.floor(good.length * 0.4); i < Math.floor(good.length * 0.8); i++) damaged[i] ^= 0xa5;
    expect(await code(v().inspect({ buffer: damaged, filename: 'a.jpg', mimetype: 'image/jpeg' }))).not.toBe('ok');
    expect(await code(v().inspect({ buffer: await jpeg(30, 30), filename: 'a.jpg', mimetype: 'image/jpeg' }))).toBe('IMAGE_TOO_SMALL');
    expect(await code(v().inspect({ buffer: await png(2100, 120), filename: 'a.png', mimetype: 'image/png' }))).toBe('IMAGE_TOO_LARGE');
    expect(await code(v({ DOCUMENT_IMAGE_MAX_PIXELS: 5000 }).inspect({ buffer: await png(200, 200), filename: 'a.png', mimetype: 'image/png' }))).toBe('IMAGE_TOO_LARGE');
    expect(await code(v().inspect({ buffer: Buffer.concat([(await png()).subarray(0, 40)]), filename: 'a.png', mimetype: 'image/png' }))).not.toBe('ok');
  });

  it('bounds concurrent image decoding: beyond the queue the validator answers 503 instead of buffering without limit', async () => {
    const val = v({ DOCUMENT_IMAGE_MAX_CONCURRENT: 1, DOCUMENT_IMAGE_MAX_QUEUED: 0 });
    const big = await png(900, 900);
    const results = await Promise.all([1, 2, 3].map(() => code(val.inspect({ buffer: big, filename: 'a.png', mimetype: 'image/png' }))));
    expect(results).toContain('ok');
    expect(results.some((r) => r === 'DOCUMENT_PROCESSOR_BUSY')).toBe(true);
  });
});

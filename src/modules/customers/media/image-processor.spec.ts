import sharp from 'sharp';
import { ProfileImageProcessor, ProcessorLimits } from './image-processor';

const LIMITS: ProcessorLimits = { maxBytes: 5 * 1024 * 1024, minSide: 32, maxSide: 4096, maxPixels: 16_000_000, maxConcurrent: 2, maxQueued: 8, jpegQuality: 85 };
const MARK = 'GPSLatitude-SECRET-EXIF';

const jpeg = (w = 64, h = 64, o: { exif?: boolean; orientation?: number; noise?: boolean } = {}) => {
  let p = sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 30, b: 30 }, ...(o.noise ? { noise: { type: 'gaussian' as const, mean: 128, sigma: 60 } } : {}) } }).jpeg({ quality: 90 });
  if (o.exif !== false) p = p.withExif({ IFD0: { ImageDescription: MARK }, IFD3: { GPSLatitudeRef: 'N' } });
  if (o.orientation) p = p.withMetadata({ orientation: o.orientation });
  return p.toBuffer();
};
const png = (w = 64, h = 64, exif = false) => {
  let p = sharp({ create: { width: w, height: h, channels: 4, background: { r: 20, g: 120, b: 220, alpha: 0.5 } } }).png();
  if (exif) p = p.withExif({ IFD0: { ImageDescription: MARK } });
  return p.toBuffer();
};
const code = async (p: Promise<unknown>): Promise<string> => {
  try { await p; } catch (e) { const r = (e as { getResponse?: () => { code?: string } }).getResponse?.(); return r?.code ?? 'ERR'; }
  return 'OK';
};

describe('ProfileImageProcessor (decode + re-encode)', () => {
  const proc = new ProfileImageProcessor();
  const run = (b: Buffer, mime: string, name: string, l = LIMITS) => proc.process(b, mime, name, l);

  it('re-encodes a valid JPEG: decodable, metadata (EXIF, GPS, description) gone', async () => {
    const src = await jpeg(80, 60);
    expect(src.includes(Buffer.from(MARK))).toBe(true);
    const out = await run(src, 'image/jpeg', 'a.jpg');
    expect(out).toMatchObject({ mime: 'image/jpeg', ext: 'jpg', width: 80, height: 60 });
    expect(out.data.includes(Buffer.from(MARK))).toBe(false);
    const m = await sharp(out.data).metadata();
    expect([m.format, m.exif, m.icc, m.xmp]).toEqual(['jpeg', undefined, undefined, undefined]);
    expect(out.data.equals(src)).toBe(false); // never the original bytes
  });

  it('re-encodes a valid PNG and drops its eXIf chunk', async () => {
    const src = await png(64, 64, true);
    expect(src.includes(Buffer.from('eXIf'))).toBe(true);
    const out = await run(src, 'image/png', 'a.png');
    expect(out).toMatchObject({ mime: 'image/png', ext: 'png', width: 64, height: 64 });
    expect(out.data.includes(Buffer.from('eXIf'))).toBe(false);
    expect(out.data.includes(Buffer.from(MARK))).toBe(false);
    expect((await sharp(out.data).metadata()).format).toBe('png');
  });

  it('applies EXIF orientation to the pixels and does not keep the tag', async () => {
    const out = await run(await jpeg(80, 40, { orientation: 6 }), 'image/jpeg', 'a.jpg');
    expect([out.width, out.height]).toEqual([40, 80]);
    const m = await sharp(out.data).metadata();
    expect([m.width, m.height]).toEqual([40, 80]);
    expect(m.orientation ?? 1).toBe(1);
  });

  it('discards a payload appended after the image (polyglot) because only re-encoded pixels are kept', async () => {
    const src = Buffer.concat([await jpeg(), Buffer.from('<?php system($_GET[1]); ?>PK\u0003\u0004')]);
    const out = await run(src, 'image/jpeg', 'a.jpg');
    expect(out.data.includes(Buffer.from('<?php'))).toBe(false);
  });

  it('rejects corrupted pixel data', async () => {
    const src = await jpeg(128, 128, { exif: false, noise: true });
    const bad = Buffer.from(src);
    for (let i = Math.floor(bad.length * 0.4); i < Math.floor(bad.length * 0.7); i++) bad[i] ^= 0xa5;
    expect(await code(run(bad, 'image/jpeg', 'a.jpg'))).toBe('INVALID_IMAGE');
  });

  it('rejects a JPEG whose scan data stops early even though it ends with a valid EOI', async () => {
    const src = await jpeg(128, 128, { exif: false, noise: true });
    const cut = Buffer.concat([src.subarray(0, Math.floor(src.length * 0.5)), Buffer.from([0xff, 0xd9])]);
    expect(await code(run(cut, 'image/jpeg', 'a.jpg'))).toBe('INVALID_IMAGE');
  });

  it('rejects truncated images (JPEG and PNG)', async () => {
    const j = await jpeg(128, 128, { noise: true }); const p = await png(128, 128);
    expect(await code(run(j.subarray(0, j.length - 40), 'image/jpeg', 'a.jpg'))).toBe('INVALID_IMAGE');
    expect(await code(run(p.subarray(0, p.length - 20), 'image/png', 'a.png'))).toBe('INVALID_IMAGE');
    expect(await code(run(p.subarray(0, 30), 'image/png', 'a.png'))).toMatch(/INVALID_/);
  });

  it('rejects invalid structure', async () => {
    const j = await jpeg();
    const broken = Buffer.from(j); broken[2] = 0x00; broken[3] = 0x00; // not a marker stream any more
    expect(await code(run(broken, 'image/jpeg', 'a.jpg'))).toMatch(/INVALID_/);
    const p = Buffer.from(await png()); p[20] ^= 0xff; // damaged IHDR bytes -> CRC failure
    expect(await code(run(p, 'image/png', 'a.png'))).toBe('INVALID_IMAGE');
    expect(await code(run(Buffer.from('not an image at all, just text'), 'image/png', 'a.png'))).toBe('INVALID_SIGNATURE');
  });

  it('enforces decoded dimensions and total pixel count', async () => {
    expect(await code(run(await png(4097, 40), 'image/png', 'a.png'))).toBe('IMAGE_TOO_LARGE');
    expect(await code(run(await png(40, 4097), 'image/png', 'a.png'))).toBe('IMAGE_TOO_LARGE');
    expect(await code(run(await png(4096, 4000), 'image/png', 'a.png'))).toBe('IMAGE_TOO_LARGE'); // 16.38 M pixels > 16 M cap
    expect(await code(run(await png(31, 64), 'image/png', 'a.png'))).toBe('IMAGE_TOO_SMALL');
    expect(await code(run(await png(2000, 2000), 'image/png', 'a.png'))).toBe('OK');
  });

  it('rejects unsupported formats even when named and typed as images', async () => {
    const src = { create: { width: 64, height: 64, channels: 3 as const, background: { r: 1, g: 2, b: 3 } } };
    const gif = await sharp(src).gif().toBuffer(); const webp = await sharp(src).webp().toBuffer(); const tiff = await sharp(src).tiff().toBuffer();
    for (const [buf, mime, name] of [[gif, 'image/gif', 'a.png'], [webp, 'image/webp', 'a.jpg'], [tiff, 'image/tiff', 'a.png'], [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', 'a.png']] as const)
      expect(await code(run(buf, mime, name))).toMatch(/INVALID_SIGNATURE|MIME_MISMATCH/);
  });

  it('refuses a processed file larger than the byte cap', async () => {
    expect(await code(run(await png(64, 64), 'image/png', 'a.png', { ...LIMITS, maxBytes: 150 }))).toMatch(/FILE_TOO_LARGE|IMAGE_TOO_LARGE/);
  });

  it('bounds concurrency: excess uploads queue, then are refused with 503 instead of exhausting memory', async () => {
    const big = await jpeg(1500, 1500, { exif: false, noise: true });
    const l = { ...LIMITS, maxConcurrent: 1, maxQueued: 1 };
    const results = await Promise.allSettled([1, 2, 3].map(() => proc.process(big, 'image/jpeg', 'a.jpg', l)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((rejected.reason as { getStatus(): number }).getStatus()).toBe(503);
    expect(proc.stats()).toEqual({ active: 0, queued: 0 }); // slots are always released
  });

  it('releases its slot when a decode fails', async () => {
    const l = { ...LIMITS, maxConcurrent: 1, maxQueued: 0 };
    for (let i = 0; i < 3; i++) expect(await code(proc.process(await jpeg(128, 128, { noise: true }).then((b) => b.subarray(0, 500)), 'image/jpeg', 'a.jpg', l))).toBe('INVALID_IMAGE');
    expect(await code(proc.process(await png(), 'image/png', 'a.png', l))).toBe('OK');
  });
});

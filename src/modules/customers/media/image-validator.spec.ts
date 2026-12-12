import { crc32, deflateSync } from 'node:zlib';
import { assertSafeFilename, sanitizeProfileImage } from './image-validator';

const LIMITS = { maxBytes: 5 * 1024 * 1024, minSide: 32, maxSide: 4096, maxPixels: 16_000_000 };
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(w: number, h: number, extra: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 9)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...extra, chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('profile image sanitising', () => {
  it('accepts a PNG and drops metadata chunks', () => {
    const out = sanitizeProfileImage(png(40, 40, [chunk('eXIf', Buffer.from('GPS')), chunk('tEXt', Buffer.from('k\0v'))]), 'image/png', 'a.png', LIMITS);
    expect(out).toMatchObject({ mime: 'image/png', ext: 'png', width: 40, height: 40 });
    expect(out.data.includes(Buffer.from('eXIf'))).toBe(false);
    expect(out.data.includes(Buffer.from('tEXt'))).toBe(false);
  });
  it.each([
    ['a.png', true], ['A.JPG', true], ['x.jpeg', true], ['a.gif', false], ['a.svg', false], ['a', false], ['a.php.png', false], ['../a.png', false], ['a\\b.png', false], ['a\u0000.png', false], ['.png', false], ['a.png.', false], ['x'.repeat(260) + '.png', false],
  ])('filename %j allowed=%s', (name, ok) => {
    if (ok) expect(() => assertSafeFilename(name)).not.toThrow(); else expect(() => assertSafeFilename(name)).toThrow();
  });
  it('rejects mismatches, oversize dimensions and non-images', () => {
    expect(() => sanitizeProfileImage(png(40, 40), 'image/jpeg', 'a.png', LIMITS)).toThrow();
    expect(() => sanitizeProfileImage(png(40, 40), 'image/png', 'a.jpg', LIMITS)).toThrow();
    expect(() => sanitizeProfileImage(png(10, 10), 'image/png', 'a.png', LIMITS)).toThrow(/at least/);
    expect(() => sanitizeProfileImage(Buffer.from('GIF89a......'), 'image/gif', 'a.png', LIMITS)).toThrow();
    expect(() => sanitizeProfileImage(Buffer.alloc(0), 'image/png', 'a.png', LIMITS)).toThrow();
    expect(() => sanitizeProfileImage(png(40, 40), 'image/png', 'a.png', { ...LIMITS, maxBytes: 10 })).toThrow();
    expect(() => sanitizeProfileImage(png(64, 64), 'image/png', 'a.png', { ...LIMITS, maxSide: 50 })).toThrow();
  });
});

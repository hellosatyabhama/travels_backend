import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(__dirname, 'migrations');
const cr = String.fromCharCode(13);
const lock: Record<string, string> = JSON.parse(readFileSync(join(dir, 'migrations.lock.json'), 'utf8'));
const files = readdirSync(dir).filter((f) => /^\d+-.*\.ts$/.test(f) && !f.endsWith('.spec.ts')).sort();

describe('migration immutability', () => {
  it('has a lock entry for every migration file and no entry for a missing file', () => {
    expect(Object.keys(lock).sort()).toEqual(files);
  });

  it.each(files)('%s is unchanged since it was locked', (file) => {
    const hash = createHash('sha256').update(readFileSync(join(dir, file), 'utf8').split(cr).join('')).digest('hex');
    expect(hash).toBe(lock[file]);
  });

  it('orders migrations by strictly increasing timestamp', () => {
    const ts = files.map((f) => Number(f.split('-')[0]));
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    expect(new Set(ts).size).toBe(ts.length);
  });
});

/**
 * Records the SHA-256 of every migration file in src/database/migrations/migrations.lock.json.
 * Applied migrations are immutable: src/database/migrations/migrations.lock.spec.ts fails if a
 * locked file changes or an unlocked migration exists. Run `npm run db:lock` ONLY when adding a
 * brand-new migration; never to "fix" a failing hash of an existing one.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(__dirname, '..', '..', 'src', 'database', 'migrations');
const cr = String.fromCharCode(13);
const lockPath = join(dir, 'migrations.lock.json');
const existing: Record<string, string> = (() => {
  try {
    return JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch {
    return {};
  }
})();
const next: Record<string, string> = {};
for (const f of readdirSync(dir).filter((x) => /^\d+-.*\.ts$/.test(x)).sort()) {
  const hash = createHash('sha256').update(readFileSync(join(dir, f), 'utf8').split(cr).join('')).digest('hex');
  if (existing[f] && existing[f] !== hash) {
    console.error(`REFUSING: ${f} is locked and its content changed. Applied migrations are immutable; add a new forward migration.`);
    process.exit(1);
  }
  next[f] = hash;
}
writeFileSync(lockPath, JSON.stringify(next, null, 2) + '\n');
console.log(`locked ${Object.keys(next).length} migrations`);

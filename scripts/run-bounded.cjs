#!/usr/bin/env node
/**
 * Runs a command with a hard wall-clock limit and kills its whole process tree when the limit is reached (exit code 124, with the last output lines printed so the stuck
 * suite is identifiable). Used for the long e2e runs so that a stall can never block a pipeline indefinitely. It does not alter the tests and is not Jest's forceExit.
 * Usage: node scripts/run-bounded.cjs <minutes> -- <command> [args...]
 */
const { spawn, spawnSync } = require('node:child_process');
const [, , minutes, sep, ...cmd] = process.argv;
if (!Number(minutes) || sep !== '--' || !cmd.length) { console.error('usage: node scripts/run-bounded.cjs <minutes> -- <command> [args...]'); process.exit(2); }
// npm/npx are .cmd shims on Windows and need a shell; everything else (node ...) is spawned directly so that arguments are never re-parsed
const needsShell = process.platform === 'win32' && /^(npm|npx)(\.cmd)?$/i.test(cmd[0]);
const quote = (a) => (/[\s"&|;<>()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
const child = needsShell ? spawn(`${cmd[0]} ${cmd.slice(1).map(quote).join(' ')}`, { stdio: ['inherit', 'pipe', 'pipe'], shell: true }) : spawn(cmd[0], cmd.slice(1), { stdio: ['inherit', 'pipe', 'pipe'] });
const tail = []; const keep = (b) => { for (const l of b.toString().split(/\r?\n/)) if (l.trim()) { tail.push(l); if (tail.length > 15) tail.shift(); } };
child.stdout.on('data', (b) => { process.stdout.write(b); keep(b); }); child.stderr.on('data', (b) => { process.stderr.write(b); keep(b); });
let timedOut = false;
const timer = setTimeout(() => {
  timedOut = true;
  console.error(`\nBOUNDED_RUN_TIMEOUT: no completion within ${minutes} minute(s); killing the process tree. Last output:\n${tail.join('\n')}`);
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']); else { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
  setTimeout(() => process.exit(124), 500);
}, Number(minutes) * 60_000);
child.on('exit', (code, signal) => { clearTimeout(timer); process.exit(timedOut ? 124 : (code ?? (signal ? 1 : 0))); });

/**
 * Administrator provisioning (the ONLY way to create staff accounts; there is no public endpoint).
 *
 *   npm run admin:create -- --email ops@example.com --name "Ops Lead" --role SUPER_ADMIN
 *
 * The password is NEVER a command-line argument. It is read from a hidden TTY prompt (entered twice) or,
 * for automation, from stdin with --password-stdin (first line). Hashing uses Argon2id with the same policy
 * as the API (15+ characters, no common passwords). The new account must enrol TOTP at first sign-in.
 *
 * Email verification: by default a verification message is queued through the outbox. `--email-attested`
 * records that the operator (who holds server access) vouches for the address; it is audited as such.
 */
import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { NestFactory } from '@nestjs/core';

if (existsSync('.env') && !process.env.DB_HOST) process.loadEnvFile('.env');
process.env.AUTH_MAIL_WORKER_ENABLED = 'false';
process.env.OUTBOX_DISPATCH_ENABLED = 'false';

const STAFF_ROLES = ['SUPER_ADMIN', 'ADMIN', 'OPERATIONS', 'DISPATCHER', 'FINANCE', 'SUPPORT'];

function parseArgs(argv: string[]) {
  const out: { email?: string; name?: string; role: string; attested: boolean; stdin: boolean } = { role: 'SUPER_ADMIN', attested: false, stdin: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (/^--(password|pass|pwd|secret)(=|$)/i.test(a)) throw new Error('Passwords must not be passed as arguments. Use the hidden prompt or --password-stdin.');
    if (a === '--email') out.email = argv[++i];
    else if (a === '--name') out.name = argv[++i];
    else if (a === '--role') out.role = argv[++i];
    else if (a === '--email-attested') out.attested = true;
    else if (a === '--password-stdin') out.stdin = true;
    else throw new Error(`Unknown argument ${a}`);
  }
  return out;
}

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) return reject(new Error('A TTY is required for the interactive prompt (or use --password-stdin).'));
    process.stdout.write(prompt);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    let buf = '';
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n' || c === '\u0004') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(buf);
        }
        if (c === '\u0003') { process.stdin.setRawMode(false); return reject(new Error('Cancelled')); }
        if (c === '\u007f' || c === '\b') buf = buf.slice(0, -1);
        else buf += c;
      }
    };
    process.stdin.on('data', onData);
  });
}

async function readStdinLine(): Promise<string> {
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) { rl.close(); return line; }
  throw new Error('No password received on stdin');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.email || !args.name) throw new Error('Usage: --email <address> --name <display name> [--role <ROLE>] [--email-attested] [--password-stdin]');
  if (!STAFF_ROLES.includes(args.role)) throw new Error(`Role must be one of ${STAFF_ROLES.join(', ')}`);

  let password: string;
  if (args.stdin) password = await readStdinLine();
  else {
    password = await readHidden('Password: ');
    if (password !== (await readHidden('Repeat password: '))) throw new Error('Passwords do not match');
  }

  // Loaded lazily (after .env) because ConfigModule validates the environment at import time.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module');
  const { provisionAdmin } = require('./provision') as typeof import('./provision');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const result = await provisionAdmin(app, { email: args.email, name: args.name, role: args.role, attested: args.attested }, password);
    password = '';
    console.log(`Created staff account ${result.id} (${args.role}, ${result.source}).`);
    console.log(args.attested ? 'Email recorded as operator-attested.' : 'A verification email was queued (requires OUTBOX_DISPATCH_ENABLED and SMTP).');
    console.log('The account must verify its email and enrol TOTP at first sign-in.');
  } finally {
    await app.close();
  }
}

main().catch((e: unknown) => {
  console.error(`admin:create failed: ${e instanceof Error ? e.message : 'unknown error'}`);
  process.exitCode = 1;
});

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import * as argon2 from 'argon2';
import { Client, createAuthApp, TestCtx, uniqueEmail } from '../support/auth-app';
import { provisionAdmin } from '../../scripts/admin/provision';
import { EmailVerificationService } from '../../src/modules/auth/services/email-verification.service';

const ROOT = join(__dirname, '..', '..');
const PASSWORD = 'cli provisioned strong passphrase 31';

/** Runs the real CLI in a child process against the disposable test database (env inherited from auth-env.ts). */
function cli(args: string[], stdin?: string) {
  const r = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js'), '--transpile-only', 'scripts/admin/create-admin.ts', ...args], {
    cwd: ROOT, input: stdin, encoding: 'utf8', timeout: 120_000, env: { ...process.env, LOG_LEVEL: 'error' },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

describe('admin:create provisioning', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    expect(process.env.DB_DATABASE).toMatch(/_test_/); // never the development database
    ctx = await createAuthApp();
  });
  afterAll(async () => { await ctx.close(); });

  it('creates an administrator via --password-stdin: Argon2id hash, role, audit event, no plaintext in output', async () => {
    const email = uniqueEmail('cli');
    const r = cli(['--email', email, '--name', 'CLI Admin', '--role', 'ADMIN', '--email-attested', '--password-stdin'], `${PASSWORD}\n`);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Created staff account/);
    expect(r.out).not.toContain(PASSWORD);
    const u = (await ctx.ds.query(`SELECT id, account_type, status, provisioning_source, email_verified_at FROM users WHERE email = $1`, [email]))[0];
    expect(u).toMatchObject({ account_type: 'staff', status: 'active' });
    expect(['system_bootstrap', 'admin_provisioned']).toContain(u.provisioning_source);
    const hash = (await ctx.ds.query(`SELECT password_hash FROM user_credentials WHERE user_id = $1`, [u.id]))[0].password_hash as string;
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await argon2.verify(hash, PASSWORD)).toBe(true);
    expect((await ctx.ds.query(`SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.revoked_at IS NULL`, [u.id])).map((x: any) => x.code)).toEqual(['ADMIN']);
    const ev = await ctx.ds.query(`SELECT event_type, identifier_hash, metadata FROM authentication_events WHERE user_id = $1`, [u.id]);
    expect(ev.map((e: any) => e.event_type)).toEqual(['account_provisioned']);
    expect(JSON.stringify(ev)).not.toContain(PASSWORD);
    expect(JSON.stringify(ev)).not.toContain(email);
    // sign-in is two stage: MFA enrolment is mandatory, no session before it
    const l = await new Client(ctx).post('/auth/login', { identifier: email, password: PASSWORD });
    expect(l.data.status).toBe('mfa_enrollment_required');
    expect(l.data.tokens).toBeUndefined();
  }, 150_000);

  it('rejects duplicates without changing anything', async () => {
    const email = uniqueEmail('dup');
    expect(cli(['--email', email, '--name', 'A', '--email-attested', '--password-stdin'], `${PASSWORD}\n`).code).toBe(0);
    const before = (await ctx.ds.query(`SELECT count(*)::int n FROM users WHERE email = $1`, [email]))[0].n;
    const r = cli(['--email', email, '--name', 'B', '--email-attested', '--password-stdin'], `${PASSWORD}\n`);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/already exists/);
    expect((await ctx.ds.query(`SELECT count(*)::int n FROM users WHERE email = $1`, [email]))[0].n).toBe(before);
  }, 150_000);

  it.each(['--password', '--password=hunter2hunter2hunter2', '--pass', '--pwd', '--secret'])('rejects a password given as a command-line argument (%s) before touching the database', (flag) => {
    const r = cli(['--email', uniqueEmail('arg'), '--name', 'X', flag, 'hunter2hunter2hunter2'], `${PASSWORD}\n`);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/must not be passed as arguments/);
    expect(r.out).not.toContain('hunter2hunter2hunter2');
  });

  it('enforces the password policy and the role allow-list; nothing is created', async () => {
    const email = uniqueEmail('weak');
    for (const pw of ['short', 'passwordpassword', '']) {
      const r = cli(['--email', email, '--name', 'W', '--email-attested', '--password-stdin'], `${pw}\n`);
      expect(r.code).toBe(1);
      expect(r.out).not.toContain('Created staff');
    }
    expect(cli(['--email', email, '--name', 'W', '--role', 'CUSTOMER', '--password-stdin'], `${PASSWORD}\n`).code).toBe(1);
    expect(cli(['--email', 'not-an-email', '--name', 'W', '--password-stdin'], `${PASSWORD}\n`).code).toBe(1);
    expect((await ctx.ds.query(`SELECT 1 FROM users WHERE email = $1`, [email]))).toHaveLength(0);
  }, 150_000);

  it('requires email and name; refuses interactive mode without a TTY', () => {
    expect(cli(['--password-stdin'], `${PASSWORD}\n`).code).toBe(1);
    const noTty = cli(['--email', uniqueEmail('tty'), '--name', 'T']);
    expect(noTty.code).toBe(1);
    expect(noTty.out).toMatch(/TTY is required/);
  });

  it('rolls back everything when a later provisioning step fails', async () => {
    const email = uniqueEmail('rollback');
    const spy = jest.spyOn(ctx.app.get(EmailVerificationService), 'issue').mockRejectedValueOnce(new Error('boom'));
    await expect(provisionAdmin(ctx.app, { email, name: 'RB', role: 'ADMIN', attested: false }, PASSWORD)).rejects.toThrow('boom');
    spy.mockRestore();
    for (const t of ['users', 'auth_identities']) {
      const col = t === 'users' ? 'email' : 'provider_subject';
      expect((await ctx.ds.query(`SELECT 1 FROM ${t} WHERE ${col} = $1`, [email]))).toHaveLength(0);
    }
    // and a retry succeeds; unattested admins cannot sign in before verifying the email
    const ok = await provisionAdmin(ctx.app, { email, name: 'RB', role: 'ADMIN', attested: false }, PASSWORD);
    expect(ok.id).toBeTruthy();
    expect((await new Client(ctx).post('/auth/login', { identifier: email, password: PASSWORD })).status).toBe(403);
  });

  it('has no default administrator credentials', async () => {
    const c = new Client(ctx);
    for (const [id, pw] of [['admin@example.com', 'admin'], ['admin', 'password'], ['superadmin@sbtravels.com', 'ChangeMe123!'], ['admin@sbtravels.com', 'admin123456789012']]) {
      expect((await c.post('/auth/login', { identifier: id, password: pw })).status).toBe(401);
    }
    const hardcoded = spawnSync('grep', ['-rnE', "\\bpassword\\s*[:=]\\s*['\"][^'\"]{6,}['\"]", 'scripts/admin', 'src/modules/auth'], { cwd: ROOT, encoding: 'utf8' });
    // literal assignments only (prompt strings such as 'Repeat password: ' are not credentials)
    expect(hardcoded.stdout.split('\n').filter((l) => l && !/Repeat password|Password: /.test(l))).toEqual([]);
  });
});

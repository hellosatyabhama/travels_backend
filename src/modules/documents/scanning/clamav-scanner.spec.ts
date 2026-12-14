import { createServer, Server, Socket } from 'node:net';
import { ClamAvScanner } from './clamav-scanner';

type Handler = (cmd: string, payload: Buffer, socket: Socket) => void;

/** Minimal clamd stand-in speaking the real wire protocol (null-terminated commands, length-prefixed INSTREAM chunks). */
function fakeClamd(handler: Handler): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let buf = Buffer.alloc(0);
      socket.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const nul = buf.indexOf(0);
        if (nul < 0) return;
        const cmd = buf.subarray(0, nul).toString();
        if (cmd === 'zINSTREAM') {
          let off = nul + 1; const parts: Buffer[] = [];
          for (;;) {
            if (buf.length < off + 4) return;
            const len = buf.readUInt32BE(off);
            if (len === 0) break;
            if (buf.length < off + 4 + len) return;
            parts.push(buf.subarray(off + 4, off + 4 + len)); off += 4 + len;
          }
          handler(cmd, Buffer.concat(parts), socket);
        } else handler(cmd, Buffer.alloc(0), socket);
        buf = Buffer.alloc(0);
      });
      socket.on('error', () => undefined);
    }).listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port }));
  });
}

describe('ClamAvScanner (against a protocol-faithful fake clamd)', () => {
  const servers: Server[] = [];
  afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r)))); });
  const scannerFor = async (h: Handler) => { const { server, port } = await fakeClamd(h); servers.push(server); return new ClamAvScanner({ host: '127.0.0.1', port }); };
  const reply = (s: Socket, text: string) => { s.write(`${text}\0`); s.end(); };

  it('reports clean only for an explicit "stream: OK" and streams the exact bytes in chunks', async () => {
    let got: Buffer = Buffer.alloc(0);
    const sc = await scannerFor((cmd, payload, s) => { if (cmd === 'zINSTREAM') { got = payload; reply(s, 'stream: OK'); } else if (cmd === 'zPING') reply(s, 'PONG'); else reply(s, 'ClamAV 1.4.0/27000/Mon'); });
    const data = Buffer.alloc(200_000, 7);
    const r = await sc.scan({ data, timeoutMs: 3000 });
    expect(r).toMatchObject({ outcome: 'clean', engine: 'clamav' });
    expect(got.equals(data)).toBe(true);
  });

  it('reports infected with a sanitised signature name', async () => {
    const sc = await scannerFor((cmd, _p, s) => reply(s, cmd === 'zINSTREAM' ? 'stream: Win.Test.EICAR_HDB-1 FOUND' : 'PONG'));
    const r = await sc.scan({ data: Buffer.from('x'), timeoutMs: 3000 });
    expect(r).toMatchObject({ outcome: 'infected', signature: 'Win.Test.EICAR_HDB-1' });
  });

  it('never reports clean for errors: size limit is non-retryable, other ERROR is retryable, unknown replies are protocol errors', async () => {
    const mk = (text: string) => scannerFor((cmd, _p, s) => reply(s, cmd === 'zINSTREAM' ? text : 'PONG'));
    expect(await (await mk('INSTREAM size limit exceeded. ERROR')).scan({ data: Buffer.from('x'), timeoutMs: 3000 })).toMatchObject({ outcome: 'failed', retryable: false, code: 'FILE_TOO_LARGE_FOR_SCANNER' });
    expect(await (await mk('stream: Can\'t allocate memory ERROR')).scan({ data: Buffer.from('x'), timeoutMs: 3000 })).toMatchObject({ outcome: 'failed', retryable: true, code: 'SCANNER_ERROR' });
    expect(await (await mk('whatever')).scan({ data: Buffer.from('x'), timeoutMs: 3000 })).toMatchObject({ outcome: 'failed', retryable: false, code: 'SCANNER_PROTOCOL_ERROR' });
    expect(await (await mk('')).scan({ data: Buffer.from('x'), timeoutMs: 3000 })).toMatchObject({ outcome: 'failed' });
    expect(await (await mk('stream: OK extra')).scan({ data: Buffer.from('x'), timeoutMs: 3000 })).toMatchObject({ outcome: 'failed' });
  });

  it('a daemon that never answers is a retryable timeout, not a clean result', async () => {
    const sc = await scannerFor((cmd, _p, s) => { if (cmd !== 'zINSTREAM') reply(s, 'PONG'); /* INSTREAM: stay silent */ });
    const started = Date.now();
    const r = await sc.scan({ data: Buffer.from('x'), timeoutMs: 400 });
    expect(r).toMatchObject({ outcome: 'failed', retryable: true, code: 'SCAN_TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('an unreachable daemon is a retryable SCANNER_UNAVAILABLE and availability is false', async () => {
    const { server, port } = await fakeClamd(() => undefined);
    await new Promise((r) => server.close(r)); // port now closed
    const sc = new ClamAvScanner({ host: '127.0.0.1', port });
    expect(await sc.scan({ data: Buffer.from('x'), timeoutMs: 1000 })).toMatchObject({ outcome: 'failed', retryable: true, code: 'SCANNER_UNAVAILABLE' });
    expect(await sc.isAvailable()).toEqual({ available: false, version: null });
  });

  it('availability needs a PONG and exposes the sanitised version', async () => {
    const sc = await scannerFor((cmd, _p, s) => reply(s, cmd === 'zPING' ? 'PONG' : 'ClamAV 1.4.0/27000'));
    expect(await sc.isAvailable()).toEqual({ available: true, version: 'ClamAV 1.4.0/27000' });
    const bad = await scannerFor((_c, _p, s) => reply(s, 'NOPE'));
    expect((await bad.isAvailable()).available).toBe(false);
  });
});

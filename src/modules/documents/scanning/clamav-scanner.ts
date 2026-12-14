import { Socket, createConnection } from 'node:net';
import type { MalwareScanner, ScanRequest, ScanResult } from './malware-scanner';

const CHUNK = 64 * 1024;

export interface ClamAvOptions { host: string; port: number }

/**
 * ClamAV (clamd) over TCP using the INSTREAM command. Nothing is written to disk by this client: the buffer is streamed to the
 * daemon, which must be reachable only on the private container network (never published). Dependency-free (node:net).
 *
 * Failure mapping (all fail closed): connection refused / reset / DNS -> failed(retryable SCANNER_UNAVAILABLE);
 * timeout -> failed(retryable SCAN_TIMEOUT); "size limit exceeded" -> failed(non-retryable FILE_TOO_LARGE_FOR_SCANNER);
 * any other "ERROR" reply -> failed(retryable SCANNER_ERROR); an unrecognised reply -> failed(non-retryable SCANNER_PROTOCOL_ERROR).
 */
export class ClamAvScanner implements MalwareScanner {
  readonly name = 'clamav';
  constructor(private readonly opts: ClamAvOptions) {}

  async isAvailable(): Promise<{ available: boolean; version: string | null }> {
    try {
      const pong = await this.command('zPING\0', 3000);
      if (pong.trim() !== 'PONG') return { available: false, version: null };
      const v = await this.command('zVERSION\0', 3000).catch(() => null);
      return { available: true, version: v ? v.trim().replace(/[^\x20-\x7e]/g, '').slice(0, 120) : null };
    } catch {
      return { available: false, version: null };
    }
  }

  async scan(req: ScanRequest): Promise<ScanResult> {
    let version: string | null = null;
    try {
      version = (await this.isAvailable()).version;
    } catch { /* version is informational */ }
    let reply: string;
    try {
      reply = await this.instream(req.data, req.timeoutMs);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'TIMEOUT') return { outcome: 'failed', engine: this.name, retryable: true, code: 'SCAN_TIMEOUT' };
      return { outcome: 'failed', engine: this.name, retryable: true, code: 'SCANNER_UNAVAILABLE' };
    }
    const text = reply.replace(/\0/g, '').trim();
    if (/^stream:\s*OK$/i.test(text)) return { outcome: 'clean', engine: this.name, engineVersion: version };
    const found = /^stream:\s*(.+?)\s+FOUND$/i.exec(text);
    if (found) return { outcome: 'infected', engine: this.name, engineVersion: version, signature: found[1].replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) };
    if (/size limit exceeded/i.test(text)) return { outcome: 'failed', engine: this.name, retryable: false, code: 'FILE_TOO_LARGE_FOR_SCANNER' };
    if (/ERROR$/i.test(text)) return { outcome: 'failed', engine: this.name, retryable: true, code: 'SCANNER_ERROR' };
    return { outcome: 'failed', engine: this.name, retryable: false, code: 'SCANNER_PROTOCOL_ERROR' };
  }

  private connect(timeoutMs: number): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = createConnection({ host: this.opts.host, port: this.opts.port });
      const timer = setTimeout(() => { socket.destroy(); reject(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })); }, timeoutMs);
      socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
      socket.once('error', (e) => { clearTimeout(timer); reject(e); });
    });
  }

  private async command(cmd: string, timeoutMs: number): Promise<string> {
    const socket = await this.connect(timeoutMs);
    return (await this.exchange(socket, timeoutMs, (s) => { s.write(cmd); })).replace(/\0/g, '');
  }

  private async instream(data: Buffer, timeoutMs: number): Promise<string> {
    const socket = await this.connect(Math.min(timeoutMs, 10_000));
    return this.exchange(socket, timeoutMs, (s) => {
      s.write('zINSTREAM\0');
      for (let i = 0; i < data.length; i += CHUNK) {
        const part = data.subarray(i, i + CHUNK);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.length, 0);
        s.write(len);
        s.write(part);
      }
      s.write(Buffer.alloc(4)); // zero-length chunk terminates the stream
    });
  }

  private exchange(socket: Socket, timeoutMs: number, send: (s: Socket) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let settled = false;
      const done = (err: Error | null, value?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (err) reject(err); else resolve(value ?? '');
      };
      const timer = setTimeout(() => done(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })), timeoutMs);
      socket.on('data', (d) => { chunks.push(d); if (Buffer.concat(chunks).length > 4096) done(new Error('reply too large')); });
      socket.on('end', () => done(null, Buffer.concat(chunks).toString('utf8')));
      socket.on('close', () => done(null, Buffer.concat(chunks).toString('utf8')));
      socket.on('error', (e) => done(e));
      try { send(socket); } catch (e) { done(e as Error); }
    });
  }
}

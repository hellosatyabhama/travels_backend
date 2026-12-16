import { Controller, Get, Module } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { OnGatewayConnection, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { AddressInfo } from 'node:net';
import { io as connect, Socket as ClientSocket } from 'socket.io-client';
import type { Namespace, Server, Socket } from 'socket.io';

/**
 * Phase 16.6 compatibility SPIKE (mandatory gate): proves with a real Socket.IO client, not from dependency installation, that the installed
 * @nestjs/platform-socket.io + socket.io 4 work on this application's Fastify adapter. Isolated: no database, no application modules.
 */
@WebSocketGateway({ namespace: '/spike', cors: false })
class SpikeGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer() ns!: Namespace;
  connections = 0;
  afterInit(ns: Namespace) {
    // handshake authentication happens in a namespace middleware, BEFORE any connection exists and without any HTTP guard
    ns.use((socket, next) => (socket.handshake.auth?.token === 'good-token' ? next() : next(new Error('unauthorised'))));
  }
  handleConnection() { this.connections += 1; }
  @SubscribeMessage('ping') onPing(): { v: number; type: string } { return { v: 1, type: 'pong' }; }
}
@Controller('health-spike') class HttpController { @Get() ok() { return { ok: true }; } }
@Module({ controllers: [HttpController], providers: [SpikeGateway] }) class SpikeModule {}

describe('Socket.IO on the Fastify adapter (spike)', () => {
  let app: NestFastifyApplication; let port: number; let gw: SpikeGateway;
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [SpikeModule] }).compile();
    app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.init(); await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
    gw = app.get(SpikeGateway);
  });
  afterAll(async () => { await app.close(); });
  const url = () => `http://127.0.0.1:${port}/spike`;
  const open = (auth: Record<string, unknown>): Promise<ClientSocket> => new Promise((resolve, reject) => {
    const s = connect(url(), { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    s.on('connect', () => resolve(s)); s.on('connect_error', (e) => { s.close(); reject(e); });
  });

  it('serves ordinary HTTP routes on the same server', async () => {
    const r = await app.inject({ method: 'GET', url: '/health-spike' });
    expect(r.statusCode).toBe(200); expect(r.json()).toEqual({ ok: true });
  });

  it('refuses a handshake with a bad token and accepts a good one', async () => {
    await expect(open({ token: 'bad' })).rejects.toThrow('unauthorised');
    await expect(open({})).rejects.toThrow('unauthorised');
    const s = await open({ token: 'good-token' });
    expect(s.connected).toBe(true);
    const ack = await s.timeout(2000).emitWithAck('ping');
    expect(ack).toEqual({ v: 1, type: 'pong' });
    s.close();
  });

  it('does not accept a token in the query string as authentication', async () => {
    await expect(new Promise((resolve, reject) => {
      const s = connect(`${url()}?token=good-token`, { transports: ['websocket'], reconnection: false, forceNew: true });
      s.on('connect', () => { s.close(); resolve(true); }); s.on('connect_error', (e) => { s.close(); reject(e); });
    })).rejects.toThrow('unauthorised');
  });

  it('observes connection and disconnection', async () => {
    const before = gw.connections;
    const s = await open({ token: 'good-token' });
    expect(gw.connections).toBe(before + 1);
    const size = async () => (await gw.ns.fetchSockets()).length;
    expect(await size()).toBeGreaterThanOrEqual(1);
    s.close();
    for (let i = 0; i < 40 && (await size()) > 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(await size()).toBe(0);
  });

  it('shuts down cleanly with a client still connected (no hang, client sees the disconnect)', async () => {
    const mod = await Test.createTestingModule({ imports: [SpikeModule] }).compile();
    const a2 = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    a2.useWebSocketAdapter(new IoAdapter(a2));
    await a2.init(); await a2.listen(0, '127.0.0.1');
    const p2 = (a2.getHttpServer().address() as AddressInfo).port;
    const s = connect(`http://127.0.0.1:${p2}/spike`, { auth: { token: 'good-token' }, transports: ['websocket'], reconnection: false, forceNew: true });
    await new Promise<void>((r) => s.on('connect', () => r()));
    const gone = new Promise<string>((r) => s.on('disconnect', (reason) => r(reason)));
    const t0 = Date.now(); await a2.close();
    expect(await gone).toBeTruthy(); expect(Date.now() - t0).toBeLessThan(5000);
    s.close();
  });
});

import { ConfigService } from '@nestjs/config';

const workers: Array<{ args: unknown[]; close: jest.Mock; waitUntilReady: jest.Mock; on: jest.Mock }> = [];
jest.mock('bullmq', () => ({
  Worker: jest.fn().mockImplementation((...args: unknown[]) => {
    const w = {
      args,
      close: jest.fn().mockResolvedValue(undefined),
      waitUntilReady: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
    };
    workers.push(w);
    return w;
  }),
}));

import { OutboxConsumer, OutboxConsumerRegistry, OutboxRouter, UnroutableOutboxEventError } from './outbox-consumers';

const consumer = (name: string, types: string[], enabled = true): OutboxConsumer => ({
  name,
  eventTypes: types,
  enabled,
  handle: jest.fn().mockResolvedValue(undefined),
});

function build(env: Record<string, unknown> = {}) {
  const config = {
    getOrThrow: (k: string) => (env[k] ?? (k === 'REDIS_HOST' ? '127.0.0.1' : undefined)),
    get: (k: string, d?: unknown) => env[k] ?? d,
  } as unknown as ConfigService;
  const registry = new OutboxConsumerRegistry();
  const router = new OutboxRouter(registry, config);
  return { registry, router };
}

describe('OutboxRouter worker lifecycle', () => {
  beforeEach(() => {
    workers.length = 0;
  });

  it('starts the worker when the first enabled consumer registers AFTER bootstrap (hook-order independence)', async () => {
    const { registry, router } = build();
    await router.onApplicationBootstrap(); // global OutboxModule bootstraps before DocumentsModule
    expect(workers).toHaveLength(0);
    registry.register(consumer('document-scan', ['document.scan.requested']));
    expect(workers).toHaveLength(1);
  });

  it('starts the worker when a consumer registered before bootstrap', async () => {
    const { registry, router } = build();
    registry.register(consumer('auth-mail', ['auth.mail']));
    await router.onApplicationBootstrap();
    expect(workers).toHaveLength(1);
    expect(router.isRunning()).toBe(true);
  });

  it('never creates two workers', async () => {
    const { registry, router } = build();
    registry.register(consumer('a', ['a.x']));
    registry.register(consumer('b', ['b.x']));
    await router.onApplicationBootstrap();
    await router.onApplicationBootstrap();
    expect(workers).toHaveLength(1);
  });

  it('does not start for disabled consumers only, and reports not running', async () => {
    const { registry, router } = build();
    registry.register(consumer('off', ['off.x'], false));
    await router.onApplicationBootstrap();
    expect(workers).toHaveLength(0);
    expect(router.isRunning()).toBe(false);
    expect(router.isReady()).toBe(false);
  });

  it('awaits worker readiness and exposes isReady', async () => {
    const { registry, router } = build();
    registry.register(consumer('a', ['a.x']));
    await router.onApplicationBootstrap();
    expect(workers[0].waitUntilReady).toHaveBeenCalled();
    expect(router.isReady()).toBe(true);
  });

  it('keeps the baseline fixed sb-travels prefix (ignores QUEUE_PREFIX) and uses the configured redis connection', async () => {
    const def = build();
    def.registry.register(consumer('a', ['a.x']));
    await def.router.onApplicationBootstrap();
    expect((workers[0].args[2] as any).prefix).toBe('sb-travels');
    const custom = build({ QUEUE_PREFIX: 'itest-1', REDIS_PORT: 6399 });
    custom.registry.register(consumer('a', ['a.x']));
    await custom.router.onApplicationBootstrap();
    const opts = workers[1].args[2] as any;
    expect(opts.prefix).toBe('sb-travels');
    expect(opts.connection.port).toBe(6399);
  });

  it('closes the worker on destroy', async () => {
    const { registry, router } = build();
    registry.register(consumer('a', ['a.x']));
    await router.onApplicationBootstrap();
    await router.onModuleDestroy();
    expect(workers[0].close).toHaveBeenCalledTimes(1);
    expect(router.isRunning()).toBe(false);
  });

  it('does not start a worker after destroy', async () => {
    const { registry, router } = build();
    await router.onModuleDestroy();
    registry.register(consumer('late', ['late.x']));
    expect(workers).toHaveLength(0);
  });
});

describe('OutboxConsumerRegistry / routing semantics', () => {
  it('rejects a duplicate event type owned by another consumer, allows idempotent re-register', () => {
    const { registry } = build();
    registry.register(consumer('a', ['x']));
    registry.register(consumer('a', ['x']));
    expect(() => registry.register(consumer('b', ['x']))).toThrow(/already has consumer a/);
  });

  it('routedTypes lists disabled consumers too; enabledConsumers does not', () => {
    const { registry } = build();
    registry.register(consumer('a', ['x']));
    registry.register(consumer('b', ['y'], false));
    expect(registry.routedTypes().sort()).toEqual(['x', 'y']);
    expect(registry.enabledConsumers().map((c) => c.name)).toEqual(['a']);
  });

  it('routes to the owning consumer and fails visibly for unroutable/disabled types', async () => {
    const { registry, router } = build();
    const a = consumer('a', ['x']);
    registry.register(a);
    registry.register(consumer('b', ['y'], false));
    const job = (t: string) => ({ name: t, attemptsMade: 0, data: { eventType: t } }) as any;
    await router.route(job('x'));
    expect(a.handle).toHaveBeenCalledTimes(1);
    await expect(router.route(job('y'))).rejects.toBeInstanceOf(UnroutableOutboxEventError);
    await expect(router.route(job('z'))).rejects.toBeInstanceOf(UnroutableOutboxEventError);
  });
});

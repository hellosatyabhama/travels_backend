import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap/configure-app';
import {
  RateLimitService,
} from '../src/infrastructure/security/rate-limit.service';

jest.setTimeout(30000);

describe('Distributed rate limiting (e2e)', () => {
  let app: NestFastifyApplication;
  let service: RateLimitService;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );

    await configureApp(app);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    service = app.get(RateLimitService);
  });

  it('allows requests within the configured limit', async () => {
    const identifier = randomUUID();

    const result = await service.consume(identifier, 2, 30);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(1);
  });

  it('rejects requests exceeding the configured limit', async () => {
    const identifier = randomUUID();

    await service.consume(identifier, 2, 30);
    await service.consume(identifier, 2, 30);

    const result = await service.consume(identifier, 2, 30);

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('handles concurrent requests atomically', async () => {
    const identifier = randomUUID();

    const results = await Promise.all(
      Array.from(
        { length: 10 },
        () => service.consume(identifier, 3, 30),
      ),
    );

    expect(
      results.filter((result) => result.allowed),
    ).toHaveLength(3);
  });

  it('isolates independent identifiers', async () => {
    const first = await service.consume(randomUUID(), 1, 30);
    const second = await service.consume(randomUUID(), 1, 30);

    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });
});

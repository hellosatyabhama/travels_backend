import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap/configure-app';

jest.setTimeout(30000);

describe('Application foundation (e2e)', () => {
  let app: NestFastifyApplication;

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
  });

  it('returns standardized success response', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().success).toBe(true);
    expect(response.json().data.name).toBe('SB Travels API');
    expect(response.json().meta.requestId).toBeTruthy();
  });

  it('returns standardized 404 response', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/non-existent-route',
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().success).toBe(false);
    expect(response.json().error.code).toBe('NOT_FOUND');
  });

  it('returns security headers', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1',
    });

    expect(
      response.headers['x-content-type-options'],
    ).toBe('nosniff');
  });

  it('returns matching request correlation ID', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1',
    });

    expect(response.headers['x-request-id']).toBe(
      response.json().meta.requestId,
    );
  });

  it('generates unique request IDs', async () => {
    const first = await app.inject({
      method: 'GET',
      url: '/v1',
    });

    const second = await app.inject({
      method: 'GET',
      url: '/v1',
    });

    expect(first.headers['x-request-id']).not.toBe(
      second.headers['x-request-id'],
    );
  });

  it('returns rate limiting headers', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1',
    });

    expect(response.headers['x-ratelimit-limit']).toBeTruthy();
    expect(
      response.headers['x-ratelimit-remaining'],
    ).toBeDefined();
  });

  it('preserves raw health responses', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/health/live',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().status).toBe('ok');
    expect(response.json().success).toBeUndefined();
    expect(
      response.headers['x-ratelimit-limit'],
    ).toBeUndefined();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });
});

jest.setTimeout(30000);

import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap/configure-app';

describe('Application foundation (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );

    await configureApp(app);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  it('GET /v1 returns 200', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1',
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('Hello World!');
  });

  it('Unknown route returns 404', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/non-existent-route',
    });

    expect(response.statusCode).toBe(404);
  });

  it('Security headers are enabled', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1',
    });

    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });
});


import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap/configure-app';
import { RedisService } from '../src/infrastructure/redis/redis.service';

jest.setTimeout(30000);

describe('Infrastructure integration (e2e)', () => {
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

  it('PostgreSQL connection is initialized', async () => {
    const dataSource = app.get(DataSource);

    expect(dataSource.isInitialized).toBe(true);

    const result = await dataSource.query(
      'SELECT 1 AS connected',
    );

    expect(result[0].connected).toBe(1);
  });

  it('PostGIS extension is available', async () => {
    const dataSource = app.get(DataSource);

    const result = await dataSource.query(
      'SELECT PostGIS_Version() AS version',
    );

    expect(result[0].version).toBeTruthy();
  });

  it('Database timezone is UTC', async () => {
    const dataSource = app.get(DataSource);

    const result = await dataSource.query(
      "SELECT current_setting('TimeZone') AS timezone",
    );

    expect(result[0].timezone).toBe('UTC');
  });

  it('Required PostgreSQL extensions are available', async () => {
    const dataSource = app.get(DataSource);

    const result = await dataSource.query(
      'SELECT extname FROM pg_extension',
    );

    const extensions = result.map(
      (row: { extname: string }) => row.extname,
    );

    expect(extensions).toEqual(
      expect.arrayContaining([
        'postgis',
        'btree_gist',
        'pgcrypto',
        'citext',
      ]),
    );
  });

  it('Redis responds to PING', async () => {
    const redis = app.get(RedisService);

    expect(await redis.ping()).toBe(true);
  });

  it('Liveness endpoint returns 200', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/health/live',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().status).toBe('ok');
  });

  it('Readiness confirms database and Redis', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/health/ready',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().services).toEqual({
      database: 'up',
      redis: 'up',
    });
  });

  it('Swagger OpenAPI document is available', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/docs-json',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().openapi).toBeTruthy();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });
});

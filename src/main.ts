import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap/configure-app';
import { parseTrustProxy } from './bootstrap/trust-proxy';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: false,
      bodyLimit: 1048576,
      trustProxy: parseTrustProxy(process.env.TRUST_PROXY) as never,
    }),
  );

  await configureApp(app);

  const config = app.get(ConfigService);
  const port = config.get<number>('PORT', 3000);
  const prefix = config.get<string>('API_PREFIX', 'v1');

  await app.listen(port, '0.0.0.0');

  const logger = new Logger('Bootstrap');

  logger.log(`SB Travels API running on port ${port}`);
  logger.log(`API prefix: /${prefix}`);

  if (config.get<boolean>('SWAGGER_ENABLED', false)) {
    logger.log(`Swagger: http://localhost:${port}/docs`);
  }
}

bootstrap().catch((error: unknown) => {
  const logger = new Logger('Bootstrap');
  logger.error(error instanceof Error ? error.message : 'Startup failed');
  process.exitCode = 1;
});

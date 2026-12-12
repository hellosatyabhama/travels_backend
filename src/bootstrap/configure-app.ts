import { registerRequestHooks } from './request-hooks';
import { AppLoggerService } from '../infrastructure/logger/app-logger.service';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from '@fastify/helmet';
import compress from '@fastify/compress';
import multipart from '@fastify/multipart';

export async function configureApp(app: NestFastifyApplication) {
  const appLogger = app.get(AppLoggerService);
  app.useLogger(appLogger);

  registerRequestHooks(
    app.getHttpAdapter().getInstance(),
    appLogger,
  );
  const config = app.get(ConfigService);

  const prefix = config.get<string>('API_PREFIX', 'v1');
  const swaggerEnabled = config.get<boolean>('SWAGGER_ENABLED', false);

  app.setGlobalPrefix(prefix);

  await app.register(helmet, {
    contentSecurityPolicy: swaggerEnabled ? false : undefined,
  });

  await app.register(compress);

  await app.register(multipart, {
    limits: {
      fileSize: config.get<number>('MAX_FILE_SIZE', 10485760),
      files: 5,
    },
  });

  const origins = config
    .get<string>('CORS_ORIGINS', '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Request-ID',
      'X-CSRF-Protection',
    ],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('SB Travels API')
      .setDescription('Travel Booking Platform API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);

    SwaggerModule.setup('docs', app, document, {
      jsonDocumentUrl: 'docs-json',
      swaggerOptions: {
        persistAuthorization: false,
      },
    });
  }

  app.enableShutdownHooks();
}


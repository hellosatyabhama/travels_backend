import { registerRequestHooks } from './request-hooks';
import { AppLoggerService } from '../infrastructure/logger/app-logger.service';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from '@fastify/helmet';
import compress from '@fastify/compress';
import multipart from '@fastify/multipart';
import { Readable } from 'node:stream';

import { IoAdapter } from '@nestjs/platform-socket.io';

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

  // Payment webhooks are signed over the EXACT bytes the provider sent, so the raw body is captured for that one path only (never app-wide),
  // bounded by PAYMENT_WEBHOOK_MAX_BYTES, and handed on unchanged for normal JSON parsing.
  const webhookPath = `/${prefix}/webhooks/razorpay`;
  const webhookMax = config.get<number>('PAYMENT_WEBHOOK_MAX_BYTES', 65536);
  app.getHttpAdapter().getInstance().addHook('preParsing', async (request, reply, payload) => {
    if (request.method !== 'POST' || request.url.split('?')[0] !== webhookPath) return payload;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of payload as AsyncIterable<Buffer | string>) {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += b.length;
      if (size > webhookMax) { void reply.code(413).send({ statusCode: 413, message: 'WEBHOOK_TOO_LARGE: the event is too large', code: 'WEBHOOK_TOO_LARGE' }); return Readable.from([]); }
      chunks.push(b);
    }
    const raw = Buffer.concat(chunks);
    (request as unknown as { rawBody?: Buffer }).rawBody = raw;
    const stream = Readable.from([raw]) as Readable & { receivedEncodedLength?: number };
    stream.receivedEncodedLength = raw.length;
    return stream;
  });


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

  app.useWebSocketAdapter(new IoAdapter(app)); // Socket.IO on the same Fastify server (tracking gateway, namespace /tracking)
  app.enableShutdownHooks();
}


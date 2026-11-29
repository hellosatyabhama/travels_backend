import { randomUUID } from 'node:crypto';
import { FastifyInstance } from 'fastify';
import {
  AppLoggerService,
} from '../infrastructure/logger/app-logger.service';

export function registerRequestHooks(
  server: FastifyInstance,
  logger: AppLoggerService,
): void {
  const requestIds = new WeakMap<object, string>();
  const startTimes = new WeakMap<object, bigint>();

  server.addHook('onRequest', async (request, reply) => {
    const requestId = randomUUID();

    request.id = requestId;

    requestIds.set(request, requestId);
    startTimes.set(request, process.hrtime.bigint());

    reply.header('X-Request-ID', requestId);
  });

  server.addHook('onResponse', async (request, reply) => {
    const started = startTimes.get(request);

    const durationMs = started
      ? Number(process.hrtime.bigint() - started) / 1e6
      : 0;

    logger.request({
      requestId: requestIds.get(request) ?? request.id,
      method: request.method,
      route: request.routeOptions?.url ?? 'unmatched',
      statusCode: reply.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    });
  });
}

import { randomUUID } from 'node:crypto';
import { FastifyRequest } from 'fastify';

export function createRequestId(): string {
  return randomUUID();
}

export function getRequestId(
  request: FastifyRequest,
): string {
  return request.id || createRequestId();
}

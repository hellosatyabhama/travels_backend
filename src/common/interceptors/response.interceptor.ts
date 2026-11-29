import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FastifyRequest, FastifyReply } from 'fastify';
import { Observable, map } from 'rxjs';
import {
  RAW_RESPONSE_KEY,
} from '../decorators/raw-response.decorator';
import { getRequestId } from '../utils/request-id.util';

@Injectable()
export class ResponseInterceptor
  implements NestInterceptor
{
  constructor(
    private readonly reflector: Reflector,
  ) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const raw = this.reflector.getAllAndOverride<boolean>(
      RAW_RESPONSE_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (raw || context.getType() !== 'http') {
      return next.handle();
    }

    const request =
      context.switchToHttp().getRequest<FastifyRequest>();

    const reply =
      context.switchToHttp().getResponse<FastifyReply>();

    return next.handle().pipe(
      map((data: unknown) => {
        if (
          data instanceof StreamableFile ||
          reply.statusCode === 204 ||
          reply.statusCode === 304 ||
          reply.sent
        ) {
          return data;
        }

        return {
          success: true,
          data: data ?? null,
          meta: {
            requestId: getRequestId(request),
            timestamp: new Date().toISOString(),
          },
        };
      }),
    );
  }
}

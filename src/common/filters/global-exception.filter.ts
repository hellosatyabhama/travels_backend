import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import {
  FastifyReply,
  FastifyRequest,
} from 'fastify';
import { ErrorCode } from '../constants/error-codes';
import { getRequestId } from '../utils/request-id.util';
import {
  AppLoggerService,
} from '../../infrastructure/logger/app-logger.service';

@Injectable()
@Catch()
export class GlobalExceptionFilter
  implements ExceptionFilter
{
  constructor(
    private readonly logger: AppLoggerService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const request = context.getRequest<FastifyRequest>();
    const reply = context.getResponse<FastifyReply>();

    if (reply.sent) {
      return;
    }

    let status = HttpStatus.INTERNAL_SERVER_ERROR;

    let code: string = ErrorCode.INTERNAL_SERVER_ERROR;
    let message = 'An unexpected error occurred';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();

      const response = exception.getResponse();

      const retryAfter = (response as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
      if (typeof retryAfter === 'number') {
        reply.header('Retry-After', Math.max(1, Math.ceil(retryAfter)));
      }

      code = this.resolveCode(status);

      if (status < 500) {
        if (typeof response === 'string') {
          message = response;
        } else {
          const body = response as Record<string, unknown>;

          if (Array.isArray(body.message)) {
            code = ErrorCode.VALIDATION_ERROR;
            message = 'Request validation failed';
            details = body.message;
          } else if (typeof body.message === 'string') {
            message = body.message;
            if (typeof body.code === 'string' && /^[A-Z_]{3,40}$/.test(body.code)) code = body.code;
          } else {
            message = exception.message;
          }
        }
      } else if (status === 503) {
        message = 'Service temporarily unavailable';
        // Payment and refund flows must tell the client WHICH recoverable condition occurred (provider off, provider unreachable, outcome not yet
        // known) so the app does not retry blindly. Only these two code families pass through, and their text is always our own static message.
        const body = typeof response === 'object' && response !== null ? (response as Record<string, unknown>) : {};
        if (typeof body.code === 'string' && /^(PAYMENT|REFUND|TRACKING)_[A-Z_]{3,40}$/.test(body.code) && typeof body.message === 'string') {
          code = body.code;
          message = body.message;
        }
      }
    }

    const requestId = getRequestId(request);

    if (status >= 500) {
      this.logger.error(
        `Request failed: ${requestId}; status=${status}`,
        GlobalExceptionFilter.name,
      );
    }

    const route = request.routeOptions?.url ?? '';

    if (
      status === 503 &&
      /\/health(?:\/ready)?$/.test(route) &&
      exception instanceof HttpException
    ) {
      reply.status(status).send(exception.getResponse());
      return;
    }

    reply.status(status).send({
      success: false,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
      meta: {
        requestId,
        timestamp: new Date().toISOString(),
      },
    });
  }

  private resolveCode(status: number): string {
    const codes: Record<number, string> = {
      400: ErrorCode.BAD_REQUEST,
      401: ErrorCode.UNAUTHORIZED,
      403: ErrorCode.FORBIDDEN,
      404: ErrorCode.NOT_FOUND,
      405: ErrorCode.METHOD_NOT_ALLOWED,
      409: ErrorCode.CONFLICT,
      413: ErrorCode.PAYLOAD_TOO_LARGE,
      415: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
      422: ErrorCode.UNPROCESSABLE_ENTITY,
      429: ErrorCode.RATE_LIMIT_EXCEEDED,
      500: ErrorCode.INTERNAL_SERVER_ERROR,
      503: ErrorCode.SERVICE_UNAVAILABLE,
    };

    return codes[status] ?? ErrorCode.HTTP_ERROR;
  }
}

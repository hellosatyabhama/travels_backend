import {
  Injectable,
  LoggerService as NestLoggerService,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import pino, { DestinationStream, Logger } from 'pino';

@Injectable()
export class AppLoggerService
  implements NestLoggerService
{
  private readonly logger: Logger;

  /** Test seam: when set BEFORE the application is created, the real logger writes here (so tests can inspect emitted output). Unset in production. */
  static destination?: DestinationStream;

  constructor(config: ConfigService) {
    this.logger = pino({
      name: 'sb-travels',
      level: config.get<string>('LOG_LEVEL', 'info'),
      timestamp: pino.stdTimeFunctions.isoTime,

      redact: {
        paths: [
          'password',
          'token',
          'accessToken',
          'refreshToken',
          'otp',
          'secret',
          'authorization',
          'cookie',
          '*.password',
          '*.token',
          '*.accessToken',
          '*.refreshToken',
          '*.otp',
          '*.secret',
          'pan', 'documentNumber', 'licenceNumber', 'document_number', 'licence_number', 'pan_encrypted', 'document_number_encrypted', 'licence_number_encrypted', 'licence_number_hash',
          '*.pan', '*.documentNumber', '*.licenceNumber', '*.document_number', '*.licence_number', '*.pan_encrypted', '*.document_number_encrypted', '*.licence_number_encrypted', '*.licence_number_hash',
          'req.headers.authorization',
          'req.headers.cookie',
          'req.body',
          'res.headers["set-cookie"]',
        ],
        censor: '[REDACTED]',
      },
    }, AppLoggerService.destination);
  }

  log(message: unknown, ...optionalParams: unknown[]) {
    this.logger.info(
      { context: this.context(optionalParams) },
      this.safeMessage(message),
    );
  }

  error(message: unknown, ...optionalParams: unknown[]) {
    this.logger.error(
      { context: this.context(optionalParams) },
      this.safeMessage(message),
    );
  }

  warn(message: unknown, ...optionalParams: unknown[]) {
    this.logger.warn(
      { context: this.context(optionalParams) },
      this.safeMessage(message),
    );
  }

  debug(message: unknown, ...optionalParams: unknown[]) {
    this.logger.debug(
      { context: this.context(optionalParams) },
      this.safeMessage(message),
    );
  }

  verbose(message: unknown, ...optionalParams: unknown[]) {
    this.logger.trace(
      { context: this.context(optionalParams) },
      this.safeMessage(message),
    );
  }

  fatal(message: unknown, ...optionalParams: unknown[]) {
    this.logger.fatal(
      { context: this.context(optionalParams) },
      this.safeMessage(message),
    );
  }

  request(data: {
    requestId: string;
    method: string;
    route: string;
    statusCode: number;
    durationMs: number;
  }) {
    this.logger.info(data, 'HTTP request completed');
  }

  private context(params: unknown[]): string | undefined {
    const last = params[params.length - 1];

    return typeof last === 'string' ? last : undefined;
  }

  private safeMessage(message: unknown): string {
    if (typeof message === 'string') {
      return message;
    }

    if (message instanceof Error) {
      return message.name;
    }

    return 'Application event';
  }
}

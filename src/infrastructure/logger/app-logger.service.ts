import {
  Injectable,
  LoggerService as NestLoggerService,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import pino, { DestinationStream, Logger } from 'pino';


/**
 * Precise locations must never reach a log line (Phase 16). Field-name redaction alone is not enough (a body, an array of events, a GeoJSON object, a
 * geometry hex string or an echoed database detail can all carry a position), so every logged object is also scrubbed structurally and every string by pattern.
 */
const POSITION_KEYS = /^(lat|lng|lon|long|latitude|longitude|coordinates?|coords?|location|position|geom|geometry|point|points|events|locations|route|polyline)$/i;
const SECRET_KEYS = /^(authorization|cookie|token|access_?token|refresh_?token|password|secret|auth)$/i;
const COORD_PAIR = /-?\d{1,3}\.\d{3,}\s*[,;\s]\s*-?\d{1,3}\.\d{3,}/g;
const WKT = /\b(?:SRID=\d+;)?(?:MULTI)?(?:POINT|LINESTRING|POLYGON)\s*Z?\s*\([^)]*\)/gi;
const EWKB = /\b0[01]0{0,1}[0-9a-f]{0,6}20E6[0-9a-f]{16,}\b/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
export function scrubText(t: string): string { return t.replace(WKT, '[POSITION]').replace(EWKB, '[POSITION]').replace(COORD_PAIR, '[POSITION]').replace(JWT, '[TOKEN]'); }
export function scrubForLog(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return scrubText(v);
  if (v === null || typeof v !== 'object') return v;
  if (depth > 6) return '[DEEP]';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => scrubForLog(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = POSITION_KEYS.test(k) && val !== null && typeof val === 'object' ? '[POSITION]' : POSITION_KEYS.test(k) && typeof val === 'number' ? '[POSITION]' : SECRET_KEYS.test(k) ? '[REDACTED]' : scrubForLog(val, depth + 1);
  return out;
}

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
      formatters: { log: (o: Record<string, unknown>) => scrubForLog(o) as Record<string, unknown> },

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
          'req.body', 'body', '*.body', 'latitude', 'longitude', 'lat', 'lng', '*.latitude', '*.longitude', '*.lat', '*.lng', 'location', '*.location', 'coordinates', '*.coordinates', 'events', '*.events',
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
      return scrubText(message);
    }

    if (message instanceof Error) {
      return message.name;
    }

    return 'Application event';
  }
}

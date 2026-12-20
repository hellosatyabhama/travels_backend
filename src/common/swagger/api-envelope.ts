import { applyDecorators, type Type } from '@nestjs/common';
import { ApiExtraModels, ApiProperty, ApiResponse, ApiSchema, getSchemaPath } from '@nestjs/swagger';

/**
 * OpenAPI description of the REAL runtime envelope.
 *
 * Success (`ResponseInterceptor`): `{ success: true, data, meta: { requestId, timestamp } }`; `data` is the handler's return value (a paginated
 * handler returns `{ items, pagination }`; an empty result is `[]`, never absent).
 * Failure (`GlobalExceptionFilter`): `{ success: false, error: { code, message, details? }, meta: { requestId, timestamp } }`.
 * Nothing here changes a response; it only makes the documentation say what the server sends, so a generated client unwraps `data`.
 */
@ApiSchema({ name: 'ResponseMeta' })
export class ResponseMetaDto {
  @ApiProperty({ description: 'Correlates the response with server logs; quote it when reporting a problem.' }) requestId: string;
  @ApiProperty({ format: 'date-time', description: 'When the server produced the response (UTC).' }) timestamp: string;
}
@ApiSchema({ name: 'ApiErrorBody' })
export class ApiErrorBodyDto {
  @ApiProperty({ example: 'SERVICE_AREA_NOT_COVERED', description: 'Stable machine-readable code (UPPER_SNAKE_CASE). Branch on this, never on the message.' }) code: string;
  @ApiProperty({ description: 'Human-readable text for logs and developers; not a localised customer message.' }) message: string;
  @ApiProperty({ required: false, description: 'Present for validation errors (400): the list of field messages.', oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'object' }] }) details?: unknown;
}
@ApiSchema({ name: 'ApiErrorResponse' })
export class ApiErrorResponseDto {
  @ApiProperty({ type: Boolean, enum: [false] }) success: false;
  @ApiProperty({ type: ApiErrorBodyDto }) error: ApiErrorBodyDto;
  @ApiProperty({ type: ResponseMetaDto }) meta: ResponseMetaDto;
}

type EnvelopeData = Type<unknown> | [Type<unknown>];

/** The success response of an operation: `{ success: true, data: <type or array of type>, meta }` with the real status code. */
export function ApiEnvelope(status: 200 | 201, data: EnvelopeData, description = 'Success.') {
  const item = Array.isArray(data) ? data[0] : data;
  const dataSchema = Array.isArray(data) ? { type: 'array', items: { $ref: getSchemaPath(item) } } : { $ref: getSchemaPath(item) };
  return applyDecorators(
    ApiExtraModels(ResponseMetaDto, item),
    ApiResponse({
      status, description,
      schema: {
        type: 'object', required: ['success', 'data', 'meta'],
        properties: { success: { type: 'boolean', enum: [true] }, data: dataSchema, meta: { $ref: getSchemaPath(ResponseMetaDto) } },
      },
    }),
  );
}

const ERROR_TEXT: Record<number, string> = {
  400: 'Validation failed (malformed body, query or identifier). `error.details` lists the field messages.',
  401: 'Missing, invalid or expired access token.',
  403: 'The account does not hold the required permission.',
  404: 'The record does not exist, or belongs to another customer (the two are not distinguished).',
  409: 'The request conflicts with the current state (for example the quotation is already booked, or no inventory remains).',
  422: 'A business rule refused the request. Branch on `error.code`.',
  429: 'Rate limit exceeded; retry later.',
};
/** The standard error responses an operation can return, each in the real `{ success: false, error, meta }` shape. */
export function ApiErrors(...statuses: Array<400 | 401 | 403 | 404 | 409 | 422 | 429>) {
  return applyDecorators(
    ApiExtraModels(ApiErrorResponseDto),
    ...statuses.map((s) => ApiResponse({ status: s, description: ERROR_TEXT[s], schema: { $ref: getSchemaPath(ApiErrorResponseDto) } })),
  );
}

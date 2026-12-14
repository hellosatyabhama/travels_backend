import { BadRequestException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

export interface ParsedUpload { file: { buffer: Buffer; filename: string; mimetype: string }; fields: Record<string, string> }

/**
 * Reads ONE multipart file part named "file" plus a closed allow-list of short text fields. Everything else (extra files, unknown
 * fields, repeated fields, oversize) is rejected before any decoding. The caller still validates content (signature, structure).
 */
export async function readSingleFileUpload(req: FastifyRequest, maxBytes: number, allowedFields: ReadonlySet<string>): Promise<ParsedUpload> {
  if (!req.isMultipart()) throw new UnsupportedMediaTypeException({ message: 'multipart/form-data is required', code: 'UNSUPPORTED_MEDIA_TYPE' });
  const fields: Record<string, string> = {};
  let file: ParsedUpload['file'] | undefined;
  try {
    for await (const part of req.parts({ limits: { fileSize: maxBytes, files: 1, fields: Math.max(1, allowedFields.size), fieldSize: 64 }, preservePath: true } as never)) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file' || file) throw new BadRequestException({ message: 'Exactly one file part named "file" is required', code: 'FILE_REQUIRED' });
        const buffer = await part.toBuffer();
        if (part.file.truncated) throw new PayloadTooLargeException({ message: `The file exceeds ${maxBytes} bytes`, code: 'FILE_TOO_LARGE' });
        file = { buffer, filename: part.filename, mimetype: part.mimetype };
      } else {
        if (!allowedFields.has(part.fieldname) || part.fieldname in fields) throw new BadRequestException({ message: `Unexpected field "${String(part.fieldname).slice(0, 40)}"`, code: 'UNEXPECTED_FIELD' });
        fields[part.fieldname] = String(part.value);
      }
    }
  } catch (e) {
    if (e instanceof BadRequestException || e instanceof PayloadTooLargeException) throw e;
    throw new PayloadTooLargeException({ message: `The upload is invalid or exceeds ${maxBytes} bytes`, code: 'FILE_TOO_LARGE' });
  }
  if (!file) throw new BadRequestException({ message: 'A file part named "file" is required', code: 'FILE_REQUIRED' });
  return { file, fields };
}

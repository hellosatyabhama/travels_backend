import { BadRequestException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Type } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CleanText } from '../customers/dto/transforms';

export * from './pure';
import { MAX_MINOR_BIG, istDate } from './pure';

export const like = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
export const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
export const day = (d: unknown): string | null => (d ? (d instanceof Date ? istDate(d) : String(d).slice(0, 10)) : null);

/** bigint column or driver string to a JSON-safe integer; refuses what cannot be represented exactly. */
export function minor(v: unknown): number {
  const n = typeof v === 'bigint' ? v : BigInt(String(v ?? 0));
  if (n > MAX_MINOR_BIG || n < -MAX_MINOR_BIG) throw new UnprocessableEntityException({ message: 'PRICE_OVERFLOW: an amount exceeds the supported range', code: 'PRICE_OVERFLOW' });
  return Number(n);
}
export const minorOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : minor(v));

export const notFound = (what: string, code: string) => new NotFoundException({ message: `${code}: ${what} not found`, code });
export const unprocessable = (code: string, message: string) => new UnprocessableEntityException({ message: `${code}: ${message}`, code });
export const badRequest = (code: string, message: string) => new BadRequestException({ message: `${code}: ${message}`, code });

/** Common admin list query: free text, deterministic order. Subclasses add their own filters. */
export class AdminListQuery extends PaginationDto {
  @ApiPropertyOptional({ description: 'Free text (2+ characters).' }) @IsOptional() @CleanText() @IsString() @MinLength(2) @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' }) @IsOptional() @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class PageMetaDto {
  @ApiProperty() page: number; @ApiProperty() limit: number; @ApiProperty() total: number; @ApiProperty() totalPages: number;
  @ApiProperty() hasNextPage: boolean; @ApiProperty() hasPreviousPage: boolean;
}
/** A typed paginated response, registered in OpenAPI under `name`. */
export function PagedDto<T>(item: Type<T>, name: string): Type<{ items: T[]; pagination: PageMetaDto }> {
  class Paged { @ApiProperty({ type: [item] }) items: T[]; @ApiProperty({ type: PageMetaDto }) pagination: PageMetaDto; }
  Object.defineProperty(Paged, 'name', { value: name });
  return Paged;
}

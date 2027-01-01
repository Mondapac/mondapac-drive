import { Temporal } from '@mondapac-drive/shared-kernel';
import { z } from 'zod';
import { STATEMENT_PERIODS } from '../domain/periods';
import { STATEMENT_STATUSES } from '../domain/statement';
import {
  DEFAULT_LINE_PAGE_SIZE,
  MAX_LINE_PAGE_SIZE,
} from '../application/use-cases/statements.use-case';

/** A calendar day, `YYYY-MM-DD`, in the Market's time zone. */
const day = z
  .string()
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
  .transform((value, ctx) => {
    try {
      return Temporal.PlainDate.from(value, { overflow: 'reject' });
    } catch {
      ctx.addIssue({ code: 'custom', message: 'not a day' });
      return z.NEVER;
    }
  });

/** The id of a statement in a path (a malformed one answers as a missing statement). */
export const ID_PARAM = z.uuid();

export const statementListQuery = z.strictObject({
  merchantId: z
    .uuid()
    .transform((value) => value.toLowerCase())
    .optional(),
  status: z.enum(STATEMENT_STATUSES).optional(),
});

export const prepareBody = z.strictObject({
  merchantId: z.uuid().transform((value) => value.toLowerCase()),
  period: z.enum(STATEMENT_PERIODS),
  periodStart: day,
});

export const issueBody = z.strictObject({
  expectedVersion: z.number().int().min(1).max(1_000_000),
});

const queryNumber = (max: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]{0,8}$/)
    .transform(Number)
    .pipe(z.number().max(max));

/** `all=true` answers up to 20 000 lines at once; otherwise `page` and `pageSize` (1..500). */
export const linesQuery = z.strictObject({
  page: queryNumber(1_000_000).optional(),
  pageSize: queryNumber(MAX_LINE_PAGE_SIZE).optional(),
  all: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export { DEFAULT_LINE_PAGE_SIZE };

/**
 * The merchant's fee-line listing (package 109): one delivery (`deliveryId` or
 * `externalReference`), lines recorded from an instant (`recordedFrom`, ISO 8601 with offset),
 * the page after `after` (the previous page's `next`), `limit` 1..200 (default 100).
 */
export const merchantFeeLinesQuery = z.strictObject({
  deliveryId: z
    .uuid()
    .transform((value) => value.toLowerCase())
    .optional(),
  externalReference: z.string().min(1).max(128).optional(),
  recordedFrom: z.iso
    .datetime({ offset: true })
    .transform((value) => Temporal.Instant.from(value))
    .optional(),
  after: z
    .uuid()
    .transform((value) => value.toLowerCase())
    .optional(),
  limit: queryNumber(200).optional(),
});

export const DEFAULT_MERCHANT_LINE_PAGE = 100;

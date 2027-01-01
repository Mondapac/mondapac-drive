import { HttpException } from '@nestjs/common';
import { parseId, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { z, ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { MAX_LOW_CONFIDENCE_IDS } from '../application/use-cases/admin-places.use-case';

/** The status of each refusal; any other code is 422. */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'delivery.not-found': 404,
  'places.not-found': 404,
  'places.notes-disabled': 403,
  'places.access-codes-disabled': 403,
  'places.pin-disabled': 403,
  'places.not-current-stop': 409,
  'places.note-limit': 429,
  'places.undo-expired': 409,
  'places.nothing-to-undo': 409,
  ...ACCESS_DENIED_STATUS,
});

function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

export function answer<T>(result: Result<T, { readonly code: string }>, res: Response): T {
  res.setHeader('Cache-Control', 'no-store');
  if (result.ok) return result.value;
  throw fail(STATUS[result.error.code] ?? 422, result.error.code);
}

export function parsed<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  try {
    return schema.parse(value);
  } catch (error) {
    if (error instanceof ZodError) {
      throw fail(400, 'validation.failed', {
        fields: error.issues
          .slice(0, 10)
          .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    throw error;
  }
}

/** A path id: a malformed one answers as a missing record. */
export function idOf<K extends string>(raw: string, notFound: string): Id<K> {
  const id = parseId<K>(raw.toLowerCase());
  if (!id.ok) throw fail(404, notFound);
  return id.value;
}

export const stopParam = z.enum(['pickup', 'dropoff']);

export function stopOf(raw: string): 'pickup' | 'dropoff' {
  const stop = stopParam.safeParse(raw);
  if (!stop.success) throw fail(404, 'delivery.not-found');
  return stop.data;
}

// Lengths are bounded here; the Market's own limit is the use case's.
const text = z.string().max(1000);

export const noteBody = z
  .strictObject({
    body: text.optional(),
    entrance: text.nullable().optional(),
    parking: text.nullable().optional(),
    accessCode: text.nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'at least one field',
  });

// The point used is the courier's reported position; a sent point is only checked against it.
export const pinBody = z
  .strictObject({
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    accuracyM: z.number().min(0).max(10_000).optional(),
  })
  .refine((body) => (body.lat === undefined) === (body.lng === undefined), {
    message: 'lat and lng go together',
  });

export const listQuery = z.object({
  q: z.string().max(100).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const summaryQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
});

export const idsQuery = z.object({
  ids: z
    .string()
    .max(40 * MAX_LOW_CONFIDENCE_IDS)
    .transform((value) => value.split(','))
    .pipe(z.array(z.uuid()).min(1).max(MAX_LOW_CONFIDENCE_IDS)),
});

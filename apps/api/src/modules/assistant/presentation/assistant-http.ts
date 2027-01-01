import { HttpException } from '@nestjs/common';
import { parseId, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { z } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  ...(ACCESS_DENIED_STATUS as Readonly<Record<string, number>>),
  'delivery.not-found': 404,
  'assistant.question-too-long': 400,
  'assistant.invalid-input': 400,
  'ai.not-available': 503,
  'ai.failed': 502,
});

function fail(status: number, code: string): HttpException {
  return new HttpException({ statusCode: status, code }, status);
}

export function answer<T>(result: Result<T, { readonly code: string }>, res: Response): T {
  res.setHeader('Cache-Control', 'no-store');
  if (result.ok) return result.value;
  throw fail(STATUS[result.error.code] ?? 422, result.error.code);
}

function parsed<S extends z.ZodType>(schema: S, value: unknown, res: Response): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  res.setHeader('Cache-Control', 'no-store');
  throw fail(400, 'assistant.invalid-input');
}

// In the body, never in the URL: a proxy logs URLs. The question's length is the Market's
// setting (the use case checks it); the bound here only limits the work.
const helpBody = z.strictObject({
  locale: z.string().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/),
  q: z.string().max(2000).optional(),
});

export function helpQueryOf(body: unknown, res: Response) {
  const { locale, q } = parsed(helpBody, body, res);
  return { locale, ...(q === undefined ? {} : { question: q }) };
}

const replyBody = z.strictObject({
  audience: z.enum(['merchant', 'recipient']),
  language: z.string().max(16),
});

export function replyBodyOf(body: unknown, res: Response) {
  return parsed(replyBody, body, res);
}

/** A path id: a malformed one answers as a missing delivery. */
export function deliveryIdOf(raw: string): Id<'Delivery'> {
  const id = parseId<'Delivery'>(raw);
  if (!id.ok) throw fail(404, 'delivery.not-found');
  return id.value;
}

/** The OpenAPI shape of the help body. */
export const HELP_BODY_SCHEMA = {
  type: 'object' as const,
  required: ['locale'],
  properties: {
    locale: { type: 'string' as const },
    q: { type: 'string' as const, maxLength: 2000 },
  },
};

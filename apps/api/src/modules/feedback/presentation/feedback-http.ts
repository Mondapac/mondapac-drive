import { HttpException } from '@nestjs/common';
import { parseId, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { ZodError, type ZodType } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'feedback.link-unavailable': 404,
  'feedback.delivery-not-found': 404,
  // Another courier's delivery answers as a missing one: no id oracle.
  'feedback.not-your-delivery': 404,
  'feedback.rating-not-found': 404,
  'feedback.problem-not-found': 404,
  'feedback.request-not-found': 404,
  'feedback.photo-not-found': 404,
  'feedback.text-too-long': 400,
  'feedback.score-invalid': 400,
  'feedback.tag-unknown': 400,
  'feedback.problem-type-unknown': 400,
  'feedback.window-invalid': 400,
  'feedback.tip-amount': 400,
  'feedback.rating-target': 400,
  'feedback.already-rated': 409,
  'feedback.tip-taken': 409,
  'feedback.changed': 409,
  'feedback.too-late': 409,
  'feedback.too-early': 409,
  'feedback.too-many-changes': 409,
  'feedback.too-many-problems': 409,
  'feedback.too-many-requests': 409,
  'feedback.review-not-open': 409,
  'feedback.problem-closed': 409,
  'feedback.request-closed': 409,
  'feedback.tip-closed': 409,
  'feedback.delivery-cancelled': 409,
  'feedback.action-off': 409,
  'feedback.request-kind': 409,
  'feedback.tip-unavailable': 503,
  'feedback.storage-unavailable': 503,
  ...ACCESS_DENIED_STATUS,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** Parses a body or query with zod; a refusal names the fields and issues, never the values. */
export function parsed<T>(schema: ZodType<T>, value: unknown): T {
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

/** Runs a use case and answers its value, or its refusal as an HTTP error. */
export async function answer<T>(
  run: () => Promise<Result<T, { readonly code: string; readonly message?: string }>>,
): Promise<T> {
  const result = await run();
  if (result.ok) return result.value;
  const { code, message } = result.error;
  throw fail(STATUS[code] ?? 422, code, message === undefined ? undefined : { message });
}

/** A path id of the given kind: a malformed one answers 404 with the kind's code. */
export function pathId<K extends string>(raw: string, notFound: string): Id<K> {
  const id = parseId<K>(raw.toLowerCase());
  if (!id.ok) throw fail(404, notFound);
  return id.value;
}

/** The shape of a tracking token; anything else names no link. */
const TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

export function checkedToken(token: string): string {
  if (!TOKEN.test(token)) throw fail(404, 'feedback.link-unavailable');
  return token;
}

/** The browser's languages from `Accept-Language`, most wanted first, at most 8. */
export function browserLanguages(header: string | undefined): string[] {
  if (header === undefined) return [];
  return header
    .slice(0, 200)
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q.slice(2)) || 0 };
    })
    .filter((entry) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(entry.tag))
    .sort((a, b) => b.q - a.q)
    .slice(0, 8)
    .map((entry) => entry.tag);
}

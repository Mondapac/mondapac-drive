import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { problemOf, type FieldError, type Problem } from '../domain/problem';

// HTTP plumbing of the public API v1 (package 104): refusals become RFC 9457 problem details.

/** The status of each refusal code; any other code is a broken rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'idempotency.key-invalid': 400,
  'api.scope-missing': 403,
  'delivery.not-found': 404,
  'webhook-subscription.not-found': 404,
  'proof.not-delivered': 404,
  'delivery.conflict': 409,
  'quote.price-changed': 409,
  'billing.credit-hold': 402,
  'idempotency.in-progress': 409,
  'webhook-subscription.limit': 409,
  'delivery.event-not-allowed': 403,
  'api.sandbox-only': 403,
  'webhook.host-not-allowed': 422,
  'idempotency.key-reused': 422,
  'api.rate-limited': 429,
  'api.disabled': 503,
  'address.geocoding-unavailable': 503,
  'tracking.page-unknown': 503,
  ...ACCESS_DENIED_STATUS,
});

/** Seconds a client waits before retrying a refusal that passes on its own. */
const RETRY_AFTER: Readonly<Record<string, number>> = Object.freeze({
  'address.geocoding-unavailable': 2,
  'idempotency.in-progress': 1,
});

export function statusOf(code: string): number {
  return STATUS[code] ?? (code.startsWith('webhook-url.') ? 400 : 422);
}

/** A refusal as an exception the problem filter turns into `application/problem+json`. */
export function refuse(
  status: number,
  code: string,
  extra: {
    readonly detail?: string;
    readonly errors?: readonly FieldError[];
    readonly retryAfter?: number;
  } = {},
): HttpException {
  return new HttpException(
    {
      problem: problemOf(status, code, {
        ...(extra.detail === undefined ? {} : { detail: extra.detail }),
        ...(extra.errors === undefined ? {} : { errors: extra.errors }),
      }),
      ...(extra.retryAfter === undefined ? {} : { retryAfter: extra.retryAfter }),
    },
    status,
  );
}

/** Parses a body or query with zod; a refusal names the fields and issues, never the values. */
export function parsed<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ZodError) {
      throw refuse(400, 'validation.failed', {
        errors: error.issues
          .slice(0, 10)
          .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    throw error;
  }
}

/** The value of a result, or the problem of its refusal. */
export function answer<T>(
  result: Result<
    T,
    {
      readonly code: string;
      readonly message?: string;
      readonly retryAfterSeconds?: number;
      readonly fields?: readonly FieldError[];
    }
  >,
): T {
  if (result.ok) return result.value;
  const { code, message, retryAfterSeconds, fields } = result.error;
  const retryAfter = retryAfterSeconds ?? RETRY_AFTER[code];
  throw refuse(statusOf(code), code, {
    ...(message === undefined ? {} : { detail: message }),
    ...(fields === undefined ? {} : { errors: fields }),
    ...(retryAfter === undefined ? {} : { retryAfter }),
  });
}

/** The problem an exception stands for: ours as built, any other (a platform guard's) mapped. */
export function problemOfException(exception: HttpException): {
  readonly problem: Problem;
  readonly retryAfter?: number;
} {
  const status = exception.getStatus();
  const body = exception.getResponse();
  if (typeof body === 'object' && body !== null && 'problem' in body) {
    return body as { problem: Problem; retryAfter?: number };
  }
  const code =
    typeof body === 'object' &&
    body !== null &&
    typeof (body as { code?: unknown }).code === 'string'
      ? (body as { code: string }).code
      : status === 404
        ? 'route.not-found'
        : `http.${status}`;
  return { problem: problemOf(status, code) };
}

/**
 * Answers every refusal of a v1 route as `application/problem+json` (RFC 9457), the platform
 * guards' too (a missing key, a rate limit of the origin). Only HTTP exceptions: anything else
 * stays the platform's 500, logged there.
 */
@Catch(HttpException)
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { problem, retryAfter } = problemOfException(exception);
    if (retryAfter !== undefined) res.setHeader('Retry-After', String(retryAfter));
    res.status(problem.status).type('application/problem+json').send(JSON.stringify(problem));
  }
}

import { HttpException, type Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Request } from 'express';
import { z } from 'zod';
import { echoedFieldName, fail } from './http-body';

/** At most this many field problems are answered. */
const MAX_PROBLEMS = 10;

/**
 * A JSON body of one of the portal's closed schemas (package 106): JSON only, no unknown field,
 * values never echoed and an unknown field's name only after {@link echoedFieldName}.
 */
export function portalBody<S extends z.ZodType>(
  request: Request,
  body: unknown,
  schema: S,
): z.infer<S> | HttpException {
  if (request.is('application/json') !== 'application/json') {
    return fail(415, 'request.body-unsupported');
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.flatMap((issue) =>
    issue.code === 'unrecognized_keys'
      ? issue.keys.map((key) => ({ path: echoedFieldName(key), code: 'unknown-field' }))
      : [{ path: issue.path.join('.'), code: 'format' }],
  );
  return fail(400, 'validation.failed', { fields: fields.slice(0, MAX_PROBLEMS) });
}

/** An id of a route: a UUID, or 404, as for a record that is not there. */
export function portalId(raw: string): string | HttpException {
  return z.uuid().safeParse(raw).success ? raw : fail(404, 'resource.unknown');
}

/** Logs the outcome code with the correlation id, then answers or throws. Never a value. */
export function settle<T>(
  logger: Logger,
  msg: string,
  context: CallContext,
  outcome: T | HttpException,
): T {
  logger.log({
    msg,
    outcome:
      outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (outcome instanceof HttpException) throw outcome;
  return outcome;
}

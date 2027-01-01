import { HttpException } from '@nestjs/common';
import { parseId, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

/** The status of each refusal; any other code is a broken campaign rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'incentives.campaign.not-found': 404,
  'incentives.campaign.area-unknown': 400,
  'incentives.off': 409,
  'incentives.campaign.too-many': 409,
  'incentives.campaign.not-pending': 409,
  'incentives.campaign.not-open': 409,
  'incentives.campaign.ended': 409,
  'incentives.campaign.same-admin': 403,
  'validation.failed': 400,
  ...ACCESS_DENIED_STATUS,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** Parses a body or query with zod; a refusal names the fields and issues, never the values. */
export function parsed<T>(parse: () => T): T {
  try {
    return parse();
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

/** A campaign's path id: a malformed one answers 404. */
export function campaignId(raw: string): Id<'Campaign'> {
  const id = parseId<'Campaign'>(raw.toLowerCase());
  if (!id.ok) throw fail(404, 'incentives.campaign.not-found');
  return id.value;
}

/** A cursor: a malformed one answers 400. */
export function cursorId(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const id = parseId(raw.toLowerCase());
  if (!id.ok)
    throw fail(400, 'validation.failed', { fields: [{ path: 'cursor', code: 'invalid' }] });
  return id.value;
}

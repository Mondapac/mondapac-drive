import { HttpException } from '@nestjs/common';
import { parseId, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'forecasting.open-shift.not-found': 404,
  'forecasting.service-area.unknown': 400,
  'forecasting.date-invalid': 400,
  'forecasting.time-invalid': 400,
  'forecasting.wanted-invalid': 400,
  'forecasting.off': 409,
  'forecasting.shadow': 409,
  'forecasting.open-shift.started': 409,
  'forecasting.open-shift.cancelled': 409,
  'forecasting.open-shift.closed': 409,
  'forecasting.open-shift.taken': 409,
  'forecasting.open-shift.full': 409,
  'forecasting.open-shift.day-limit': 409,
  'forecasting.open-shift.not-yet': 409,
  'forecasting.open-shift.not-taken': 409,
  'forecasting.courier-not-eligible': 403,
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

/** An open shift's path id: a malformed one answers 404. */
export function openShiftId(raw: string): Id<'OpenShift'> {
  const id = parseId<'OpenShift'>(raw.toLowerCase());
  if (!id.ok) throw fail(404, 'forecasting.open-shift.not-found');
  return id.value;
}

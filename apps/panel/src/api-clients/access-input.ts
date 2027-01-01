import { API_SCOPES, type ApiScope } from './types.ts';

export interface AccessErrors {
  readonly scopes?: 'empty';
  readonly limit?: 'range';
}

export type AccessInput =
  | {
      readonly ok: true;
      readonly scopes: readonly ApiScope[];
      readonly requestsPerMinute: number | null;
    }
  | { readonly ok: false; readonly errors: AccessErrors };

/**
 * The dialog's fields as the API's body: at least one scope, and a limit that is empty (the
 * Market default) or a whole number from 1 to the Market's highest, when that is known.
 */
export function accessInput(
  ticked: ReadonlySet<ApiScope>,
  limitText: string,
  max: number | null,
): AccessInput {
  const scopes = API_SCOPES.filter((scope) => ticked.has(scope));
  const text = limitText.trim();
  const limit = text === '' ? null : /^\d{1,6}$/u.test(text) ? Number(text) : Number.NaN;
  const errors: AccessErrors = {
    ...(scopes.length === 0 ? { scopes: 'empty' as const } : {}),
    ...(limit !== null && !(limit >= 1 && (max === null || limit <= max))
      ? { limit: 'range' as const }
      : {}),
  };
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, scopes, requestsPerMinute: limit };
}

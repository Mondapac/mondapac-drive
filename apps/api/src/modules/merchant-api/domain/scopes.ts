// The scopes of a merchant API key (package 104): what a key may do through the public API v1,
// on top of the merchant role's permissions. A key without a profile (every key issued before
// v1, such as the marketplace's) holds every scope, so nothing that works today breaks.

export const API_SCOPES = [
  'quotes:write',
  'deliveries:read',
  'deliveries:write',
  'webhooks:read',
  'webhooks:write',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export function isApiScope(value: unknown): value is ApiScope {
  return (API_SCOPES as readonly unknown[]).includes(value);
}

/**
 * The scopes as stored: known ones only, each once, in catalogue order. Throws nothing; an
 * unknown scope is dropped by the caller's validation before it gets here.
 */
export function normaliseScopes(scopes: readonly ApiScope[]): readonly ApiScope[] {
  return Object.freeze(API_SCOPES.filter((scope) => scopes.includes(scope)));
}

/** Whether `held` covers `needed`; a write scope does not imply its read scope. */
export function holdsScope(held: readonly ApiScope[], needed: ApiScope): boolean {
  return held.includes(needed);
}

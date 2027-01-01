// The API clients screens (package 104): a client is a merchant that uses the public API v1.
// Key profiles come from the merchant-api admin routes; keys and merchants from identity.

export const API_SCOPES = [
  'quotes:write',
  'deliveries:read',
  'deliveries:write',
  'webhooks:read',
  'webhooks:write',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** A scope's message key: next-intl keys hold no "." and a ":" reads badly, so both are "-". */
export const scopeId = (scope: ApiScope): string => scope.replace(':', '-');

export interface KeyProfile {
  readonly keyId: string;
  readonly merchantId: string;
  readonly scopes: readonly string[];
  /** Null: the Market's default limit. */
  readonly requestsPerMinute: number | null;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

import type { CallContext } from '@mondapac-drive/shared-kernel';

// The port behind every route a merchant API key may call (package 104, Hassan H1): the public
// API's own gate (the Market's API switch, the key's scope, its per-minute limit and the webhook
// host allow-list) applies to the older merchant routes too, so a key cannot step around v1.
// `platform/` declares it; the merchant-api module implements it (bound in `app.module.ts`).

export const API_KEY_POLICY = Symbol('API_KEY_POLICY');

export interface ApiKeyRequest {
  /** The scope the route needs, such as `deliveries:read`. */
  readonly scope: string;
  /** A webhook URL the request would subscribe; its host must pass the Market's allow-list. */
  readonly webhookUrl?: string;
  /**
   * An older route (`/delivery`, `/notifications`): a key the admin never gave a profile (the
   * marketplace's) keeps the older behaviour there, with no API switch and no per-key limit;
   * a key with a profile meets every check, as on `/v1`.
   */
  readonly legacyRoute?: boolean;
}

export type ApiKeyAdmission =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
      readonly retryAfterSeconds?: number;
    };

export interface ApiKeyPolicy {
  admit(context: CallContext, request: ApiKeyRequest): Promise<ApiKeyAdmission>;
}

/**
 * Gives a key a merchant issued itself (the portal) a profile, so it is a managed key on every
 * route: the Market's API switch and the per-key limit hold for it. Called inside the unit that
 * issues the key. Bound with {@link API_KEY_POLICY} by the merchant-api module.
 */
export const API_KEY_PROFILES = Symbol('API_KEY_PROFILES');

export interface ApiKeyProfiles {
  /** Every scope at the Market's default limit. */
  createDefault(
    context: CallContext,
    key: { readonly keyId: string; readonly merchantId: string },
  ): Promise<void>;
}

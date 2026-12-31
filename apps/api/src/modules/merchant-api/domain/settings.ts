// What the public merchant API reads of a Market (config `merchantApi`, Settings > Merchant API,
// package 104). Every switch and number is a setting; the defaults are in the Market file.

export interface MerchantApiSettings {
  /** The public API v1 answers at all; off, every v1 route answers 503 `api.disabled`. */
  readonly enabled: boolean;
  /** Outside stores may sign themselves up (the merchant portal, package 106, reads it). */
  readonly openSignUp: boolean;
  readonly defaultRequestsPerMinute: number;
  /** The highest limit an admin may give one key (a bound against a typo). */
  readonly maxRequestsPerMinute: number;
  /** How long an `Idempotency-Key` and its answer are kept, in hours. */
  readonly idempotencyHours: number;
  /** Rows of one list page when the request names no `limit`, and the most it may name. */
  readonly defaultPageSize: number;
  readonly maxPageSize: number;
  /**
   * The Market is a sandbox: its keys are test keys and a merchant may move its own deliveries
   * through a simulated courier. Only when the Market file allows it (`sandbox.allowed`, never
   * a run-time setting) and the setting is on.
   */
  readonly sandbox: boolean;
  /** The courier account the simulator records as assigned (a seeded sandbox courier). */
  readonly sandboxCourierId: string | null;
  /** Which store plugins the panel and docs offer. */
  readonly plugins: { readonly shopify: boolean; readonly woocommerce: boolean };
  /**
   * Host names a webhook endpoint may use, lower case: the host itself or a sub-domain of one.
   * Empty: any public host (the SSRF checks of notifications always apply).
   */
  readonly webhookHosts: readonly string[];
}

/**
 * Whether `host` may receive webhooks under `allowed`: equal to an entry, or ending in `.` and
 * an entry. Compared lower case; an empty list allows every host.
 */
export function webhookHostAllowed(host: string, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return true;
  const name = host.toLowerCase().replace(/\.$/u, '');
  return allowed.some((entry) => {
    const suffix = entry.toLowerCase();
    return name === suffix || name.endsWith(`.${suffix}`);
  });
}

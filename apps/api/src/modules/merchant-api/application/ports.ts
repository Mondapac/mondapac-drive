import type { MarketContext, MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { IdempotencyRecord, StoredAnswer } from '../domain/idempotency';
import type { KeyProfile } from '../domain/key-profile';
import type { MerchantApiSettings } from '../domain/settings';

/** The profiles of merchant API keys (`merchant_api.key_profiles`), in the open unit. */
export interface KeyProfileRepository {
  find(market: MarketContext, keyId: string): Promise<KeyProfile | undefined>;
  listFor(market: MarketContext, merchantId: string): Promise<KeyProfile[]>;
  /** Inserts the profile, or replaces the scopes and limit of the key's profile. */
  save(market: MarketContext, profile: KeyProfile): Promise<boolean>;
}
export const KEY_PROFILES = Symbol('KeyProfileRepository');

/** The idempotency keys (`merchant_api.idempotency_keys`), in the open unit. */
export interface IdempotencyStore {
  find(
    market: MarketContext,
    merchantId: string,
    key: string,
  ): Promise<IdempotencyRecord | undefined>;
  /** Deletes the key's row when it expired at `now`. */
  dropExpired(
    market: MarketContext,
    merchantId: string,
    key: string,
    now: Temporal.Instant,
  ): Promise<void>;
  /** Deletes up to `limit` records of the Market whose keep time ended; answers how many. */
  purgeExpired(market: MarketContext, now: Temporal.Instant, limit: number): Promise<number>;
  /** Inserts a running record; false when a row for the key exists already (a racing request). */
  begin(market: MarketContext, record: IdempotencyRecord): Promise<boolean>;
  /** Stores the first answer of a running record and how long it is kept. */
  complete(
    market: MarketContext,
    merchantId: string,
    key: string,
    answer: StoredAnswer,
    expiresAt: Temporal.Instant,
  ): Promise<void>;
  /** Removes a running record whose answer is not kept (a 5xx, 409 or 429): a retry runs again. */
  release(market: MarketContext, merchantId: string, key: string): Promise<void>;
}
export const IDEMPOTENCY_STORE = Symbol('IdempotencyStore');

/** The Market's `merchantApi` settings in force; the API is off in a Market without them. */
export interface MerchantApiSettingsProvider {
  get(marketId: MarketId): MerchantApiSettings;
}
export const MERCHANT_API_SETTINGS = Symbol('MerchantApiSettingsProvider');

/** One request of a key counted in its fixed minute, shared by every API instance. */
export interface KeyRequestCounter {
  count(subject: string): Promise<{ readonly count: number; readonly retryAfterSeconds: number }>;
}
export const KEY_REQUEST_COUNTER = Symbol('KeyRequestCounter');

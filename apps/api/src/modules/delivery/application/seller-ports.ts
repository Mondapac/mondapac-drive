import type { Id, MarketContext, Temporal } from '@mondapac-drive/shared-kernel';
import type { SellerBooking, SellerProfile } from '../domain/sellers';

/** The bookings of the sellers read model (package 67). Reads only, no address but the pickup's. */
export interface SellerReader {
  /**
   * The Market's bookings made at or after `since`, newest first, at most `limit`; `truncated`
   * says there were more. With `sellerKey`, only the bookings whose trimmed, lower-case pickup contact
   * equals it exactly (so other sellers never crowd out the cap). With `until`, only bookings
   * made before it; with `merchantId`, only that merchant's (package 101).
   */
  bookedSince(
    market: MarketContext,
    since: Temporal.Instant,
    options: {
      readonly sellerKey?: string;
      readonly limit: number;
      readonly until?: Temporal.Instant;
      readonly merchantId?: string;
    },
  ): Promise<{ readonly bookings: SellerBooking[]; readonly truncated: boolean }>;
  /** The newest booking of a seller whatever its age, or undefined when it never booked. */
  latestBooking(market: MarketContext, sellerKey: string): Promise<SellerBooking | undefined>;
}
export const SELLER_READER = Symbol('SellerReader');

/** A stored profile with the id its audit rows name. */
export interface StoredSellerProfile extends SellerProfile {
  readonly id: Id<'SellerProfile'>;
}

/** The ops profiles of sellers, inside the caller's unit of work. */
export interface SellerProfileRepository {
  find(market: MarketContext, sellerKey: string): Promise<StoredSellerProfile | undefined>;
  /** Inserts version 1; false, and nothing written, when the seller already has a profile. */
  create(
    market: MarketContext,
    profile: StoredSellerProfile & { readonly sellerKey: string },
  ): Promise<boolean>;
  /** Saves over `fromVersion` (+ 1); false when the stored version is no longer `fromVersion`. */
  update(
    market: MarketContext,
    sellerKey: string,
    fromVersion: number,
    changes: Pick<SellerProfile, 'hours' | 'handoverNotes' | 'updatedAt' | 'updatedBy'>,
  ): Promise<boolean>;
}
export const SELLER_PROFILES = Symbol('SellerProfileRepository');

// The seller read model of package 67 (`GET delivery/admin/sellers`). A seller is a pickup
// point of the marketplace: its key is the lower-case, trimmed pickup contact name of a booking.

export const SELLER_KEYS = {
  view: 'delivery.seller.view',
  manage: 'delivery.seller.manage',
} as const;

export const SELLER_RANGES = [7, 30, 90] as const;
export type SellerRange = (typeof SELLER_RANGES)[number];
export const DEFAULT_SELLER_RANGE: SellerRange = 30;

export interface SellerRow {
  readonly sellerKey: string;
  readonly name: string;
  readonly pickupAddress: string;
  readonly pickupSuburb: string | null;
  readonly pickupPostcode: string;
  readonly deliveries: number;
  readonly delivered: number;
  readonly failed: number;
  readonly cancelled: number;
  /** Whole percent 0 to 100: failed / (delivered + failed), 0 when there are none. */
  readonly failureRatePercent: number;
  readonly latePickups: number;
  readonly lastBookedAt: string;
}

export interface SellerList {
  readonly days: number;
  /** True when the window held more bookings than the API reads (10,000). */
  readonly truncated: boolean;
  readonly sellers: readonly SellerRow[];
}

export interface SellerProfile {
  readonly hours: string | null;
  readonly handoverNotes: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string;
  readonly version: number;
}

export interface LatePickup {
  readonly deliveryId: string;
  readonly number: number | null;
  readonly externalReference: string;
  readonly waitedMinutes: number;
  readonly at: string;
}

export interface SellerDay {
  /** A calendar day in the Market's zone, `YYYY-MM-DD`. */
  readonly day: string;
  readonly deliveries: number;
  readonly failed: number;
  readonly latePickups: number;
}

export interface SellerDetail {
  readonly seller: SellerRow;
  readonly profile: SellerProfile | null;
  readonly latePickups: readonly LatePickup[];
  readonly byDay: readonly SellerDay[];
}

export const HOURS_MAX = 200;
export const NOTES_MAX = 1000;

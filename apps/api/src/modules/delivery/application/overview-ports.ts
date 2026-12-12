import type { MarketContext, Temporal } from '@mondapac-drive/shared-kernel';
import type { DeliveryStatus } from '../domain/delivery-status';
import type { OverviewDelivery } from '../domain/overview';

/** How many deliveries of the Market are in each status now, and how many need attention. */
export interface LiveDeliveryCounts {
  readonly byStatus: Partial<Readonly<Record<DeliveryStatus, number>>>;
  readonly attention: number;
  /** Couriers with a delivery between assignment and hand-over. */
  readonly couriersOnDelivery: number;
}

/**
 * The dashboard's reads (package 72): the deliveries booked since an instant, with the times of
 * their lifecycle steps, and the live counts. No address and no contact but the pickup's name.
 */
export interface DeliveryOverviewReader {
  bookedSince(market: MarketContext, since: Temporal.Instant): Promise<OverviewDelivery[]>;
  liveCounts(market: MarketContext): Promise<LiveDeliveryCounts>;
}
export const DELIVERY_OVERVIEW_READER = Symbol('DeliveryOverviewReader');

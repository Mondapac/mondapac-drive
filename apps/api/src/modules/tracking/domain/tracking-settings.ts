import type { MarketId } from '@mondapac-drive/shared-kernel';

/**
 * Everything about tracking that differs by Market: the `tracking` section of
 * `config/markets/<CODE>.json`, read through the platform's MarketRegistry.
 */
export interface TrackingSettings {
  readonly marketId: MarketId;
  readonly ping: {
    readonly maxAgeSeconds: number;
    readonly maxFutureSkewSeconds: number;
    readonly minIntervalSeconds: number;
    readonly maxAccuracyMetres: number;
    readonly maxSpeedKmh: number;
  };
  readonly livePositionTtlSeconds: number;
  readonly breadcrumbRetentionDays: number;
  readonly trackingLinkTtlHours: number;
  readonly streamIntervalSeconds: number;
  readonly nearestCouriers: { readonly maxRadiusMetres: number; readonly maxResults: number };
  /** How long one road ETA is reused before routing is asked again. */
  readonly etaRefreshSeconds: number;
  /** The number a recipient calls about a delivery, E.164 (package 54). */
  readonly recipientSupportPhone: string;
  /**
   * The length of the recipient's delivery PIN (the Market's `delivery.proofOfDelivery`), so
   * the tracking page can say a PIN will be asked for; absent when the Market uses none.
   */
  readonly deliveryPinDigits?: number;
  /** The recipient tracking page, an https URL naming `{token}` once (`notifications.sms`). */
  readonly trackingPageUrl?: string;
}

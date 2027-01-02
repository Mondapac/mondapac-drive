import type { CallContext, MarketContext, MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { ServiceLevel } from '../domain/report';
import type { CourierCost, DeliveryFact, DispatchFact } from '../domain/report-facts';

/**
 * Reporting's read model of one Market. Every method runs inside the caller's unit of work;
 * writes in a read-write unit.
 */
export interface ReportFactStore {
  findDelivery(market: MarketContext, deliveryId: string): Promise<DeliveryFact | undefined>;
  /** Inserts or replaces the row; `expectedVersion` is the stored row's version (undefined: none yet). */
  saveDelivery(
    market: MarketContext,
    fact: DeliveryFact,
    expectedVersion: number | undefined,
  ): Promise<void>;
  findDispatch(market: MarketContext, deliveryId: string): Promise<DispatchFact | undefined>;
  saveDispatch(market: MarketContext, fact: DispatchFact): Promise<void>;
  /** Records a delivery's courier pay once; a second record of the same delivery changes nothing. */
  saveCourierCost(market: MarketContext, cost: CourierCost): Promise<void>;
  /**
   * Every delivery booked at or after `since` and before `until` (newest first, at most
   * {@link REPORT_ROW_CAP} + 1 so a caller can tell the cap was passed), with its dispatch facts
   * and courier pay.
   */
  bookedSince(
    market: MarketContext,
    since: Temporal.Instant,
    until: Temporal.Instant,
    serviceAreaCode: string | undefined,
  ): Promise<
    {
      readonly fact: DeliveryFact;
      readonly dispatch: DispatchFact | undefined;
      readonly cost: CourierCost | undefined;
    }[]
  >;
  /**
   * How many deliveries were booked in the period and not cancelled, in all and by seller
   * (lower-case trimmed name) and by courier (handoff 92: incidents per 1000 deliveries).
   */
  volumes(
    market: MarketContext,
    since: Temporal.Instant,
    until: Temporal.Instant,
  ): Promise<DeliveryVolumes>;
}
export const REPORT_FACT_STORE = Symbol('ReportFactStore');

/** Delivery counts of a period (see {@link ReportFactStore.volumes}). */
export interface DeliveryVolumes {
  readonly total: number;
  readonly bySeller: ReadonlyMap<string, number>;
  readonly byCourier: ReadonlyMap<string, number>;
}

/** The most deliveries one report reads. */
export const REPORT_ROW_CAP = 100_000;

/** What a report needs of the Market's configuration. */
export interface ReportSettings {
  readonly timezone: string;
  readonly currency: string;
  readonly serviceLevel: ServiceLevel;
  readonly maxDaysAhead: number;
  /** The Market's service area codes, for the filter. */
  readonly serviceAreaCodes: readonly string[];
}

export interface ReportSettingsProvider {
  get(marketId: MarketId): ReportSettings;
}
export const REPORT_SETTINGS = Symbol('ReportSettingsProvider');

/** The delivery facts reporting reads from delivery (its system read), or undefined when unknown. */
export interface DeliveryFacts {
  read(
    context: CallContext,
    deliveryId: string,
  ): Promise<Omit<DeliveryFact, 'cancelReason'> | undefined>;
}
export const DELIVERY_FACTS = Symbol('DeliveryFacts');

/** A delivered delivery's courier pay from payouts, or undefined until payouts records it. */
export interface CourierCosts {
  read(
    context: CallContext,
    deliveryId: string,
  ): Promise<{ readonly amountMinor: number; readonly currency: string } | undefined>;
}
export const COURIER_COSTS = Symbol('CourierCosts');

/**
 * An AI suggestion (handoff 84): text a model wrote, labelled as such, or why none is offered.
 * The answer never changes a record or triggers anything.
 */
export type AiSuggestion =
  | { readonly ok: true; readonly text: string; readonly model: string }
  | { readonly ok: false; readonly reason: 'not-available' | 'failed' };

/** The reporting module's AI capability (bound in infrastructure/reporting-ai.ts). */
export interface OpsSummaryWriter {
  /** Whether the summary may be offered to this caller now. Never throws. */
  available(context: CallContext): Promise<boolean>;
  /** One summary of the input (allow-listed aggregates). Never throws. */
  write(context: CallContext, input: string): Promise<AiSuggestion>;
}
export const OPS_SUMMARY_WRITER = Symbol('OPS_SUMMARY_WRITER');

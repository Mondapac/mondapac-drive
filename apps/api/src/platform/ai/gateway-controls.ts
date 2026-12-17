import { Injectable } from '@nestjs/common';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { MarketRegistry } from '../market-config/market-registry';
import type { CapabilityTask } from './capability';
import type { RouteKind } from './catalogue/route-catalogue';

/**
 * A Market's AI budget caps in US micro-dollars: the Market's day and month, and each
 * capability's day. 0 allows nothing; there is no "uncapped" (owner decision 2026-12-16: caps
 * default to 0, so nothing is spent until an admin sets them).
 */
export interface AiCaps {
  readonly marketDay: number;
  readonly marketMonth: number;
  /** By capability id; a capability without an entry has 0. */
  readonly capabilityDay: Readonly<Record<string, number>>;
}

/** Nothing allowed. */
export const ZERO_CAPS: AiCaps = Object.freeze({
  marketDay: 0,
  marketMonth: 0,
  capabilityDay: Object.freeze({}),
});

/** Where a model may process the Market's data. */
export interface AiResidency {
  readonly dataResidency: 'in-market-region';
  /** The Market's processing regions (the Market file's `ai.routing.regions`, file only). */
  readonly regions: readonly string[];
  /**
   * The route kinds an admin allows to process the data outside those regions (Settings > AI,
   * package 85): a row of one of them is usable wherever it processes; any other row only in
   * the Market's regions.
   */
  readonly outsideRegion: readonly RouteKind[];
}

/** What the gateway reads of a Market's AI settings before each `status` and `run`. */
export interface AiMarketControls {
  /** The Market's AI emergency stop: every AI capability of the Market off. */
  readonly stopped: boolean;
  /** Each capability's switch: true is on; absent or anything else is off. */
  readonly capabilities: Readonly<Record<string, boolean>>;
  readonly caps: AiCaps;
  /** Per task type, the model families to try in order. A task type without a list: no route. */
  readonly models: Readonly<Partial<Record<CapabilityTask, readonly string[]>>>;
  /**
   * Per capability, the catalogue routes to try in order (Settings > AI, package 85): the admin's
   * provider, route and fallback order. A capability with a list uses only it; one without uses
   * its task type's model families.
   */
  readonly routes: Readonly<Record<string, readonly string[]>>;
  readonly residency: AiResidency;
}

/**
 * The port the gateway reads a Market's AI settings through. Answers for the caller's Market only;
 * throws when they cannot be read, and the gateway then answers off (R8).
 */
export interface AiGatewayControls {
  read(context: CallContext): AiMarketControls;
}

export const AI_GATEWAY_CONTROLS = Symbol('AI_GATEWAY_CONTROLS');

/**
 * {@link AiGatewayControls} on the Market configuration in force: the Market file's `ai` section
 * with the changes an admin made in Settings > AI (package 69's overrides, applied by the
 * registry). The settings module stores and audits each change; this reads the result, so
 * platform/ai imports no module.
 */
@Injectable()
export class MarketConfigGatewayControls implements AiGatewayControls {
  constructor(private readonly markets: MarketRegistry) {}

  read(context: CallContext): AiMarketControls {
    const ai = this.markets.get(context.market.marketId).ai;
    return {
      stopped: ai.stopped,
      capabilities: ai.capabilities,
      caps: {
        marketDay: ai.caps.marketDayMicroUsd,
        marketMonth: ai.caps.marketMonthMicroUsd,
        capabilityDay: ai.caps.capabilityDayMicroUsd,
      },
      models: { write: ai.models.write },
      routes: ai.routes,
      residency: { ...ai.routing, outsideRegion: ai.outsideRegion },
    };
  }
}

import type { MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { MarketConfig } from './market-config';
import type { MarketOverrides } from './market-overrides';

/**
 * Thrown by `get()` for a Market this Region Stack does not host. For configuration-time
 * callers; a request, job or event is refused through `MarketContextFactory` instead.
 */
export class MarketNotHostedError extends Error {
  constructor(readonly marketId: MarketId) {
    super(`Market "${marketId}" is not hosted by this Region Stack`);
    this.name = 'MarketNotHostedError';
  }
}

/**
 * The Markets this Region Stack serves (ADR-0003). There is no default market: callers
 * always name the market, and a market outside HOSTED_MARKETS is rejected.
 *
 * It takes parsed Market ids and mints nothing: `MarketContextFactory` is the only
 * constructor of a `MarketContext` (platform-foundations 5.1).
 */
export class MarketRegistry {
  #overrides: MarketOverrides | undefined;

  constructor(private readonly markets: ReadonlyMap<MarketId, MarketConfig>) {}

  /**
   * Settings changed at run time (package 69) apply from now on: `get` answers the file's
   * configuration with the changes in force. Attached once, at boot.
   */
  attachOverrides(overrides: MarketOverrides): void {
    this.#overrides = overrides;
  }

  /** Codes of all hosted markets, in HOSTED_MARKETS order. */
  hostedMarketIds(): readonly MarketId[] {
    return [...this.markets.keys()];
  }

  isHosted(marketId: MarketId): boolean {
    return this.markets.has(marketId);
  }

  /**
   * The configuration in force: the file's, with the settings changed at run time. Read it per
   * use, not once at boot, or a change waits for a restart.
   * @throws MarketNotHostedError when the market is not hosted here (residency guard).
   */
  get(marketId: MarketId): MarketConfig {
    const market = this.defaults(marketId);
    return this.#overrides === undefined ? market : this.#overrides.apply(marketId, market);
  }

  /**
   * The configuration that was in force at an instant: what a delivery made then is paid by,
   * even when its event is handled after a later change. Same residency guard as {@link get}.
   */
  getAt(marketId: MarketId, at: Temporal.Instant): MarketConfig {
    const market = this.defaults(marketId);
    return this.#overrides === undefined ? market : this.#overrides.apply(marketId, market, at);
  }

  /**
   * The configuration of the file alone, without changes made at run time (the settings pages'
   * defaults). @throws MarketNotHostedError when the market is not hosted here.
   */
  defaults(marketId: MarketId): MarketConfig {
    const market = this.markets.get(marketId);
    if (market === undefined) throw new MarketNotHostedError(marketId);
    return market;
  }
}

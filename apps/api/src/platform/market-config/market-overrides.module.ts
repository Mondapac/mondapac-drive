import {
  Global,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Clock, MarketContext } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import { MarketContextFactory } from '../market-context/market-context.factory';
import { MarketOverrides, type OverrideEntry } from './market-overrides';
import { MarketRegistry } from './market-registry';
import { ServiceAreaDirectory } from './service-area-directory';

/** Where the approved setting changes of a Market are read from (the settings module). */
export interface MarketOverrideSource {
  load(market: MarketContext): Promise<readonly OverrideEntry[]>;
}

/** How often each process reads the approved changes again: a change made through another process (API or worker) applies within this. */
export const OVERRIDES_REFRESH_MS = 15_000;

/**
 * Keeps {@link MarketOverrides} up to date in this process (package 69): reads every hosted
 * Market's approved changes once at bootstrap and then every {@link OVERRIDES_REFRESH_MS}, and
 * at once after a change made through this process. A failed read keeps the last snapshot and
 * is logged. Without a source (a test application without the settings module) the
 * configuration is the files'.
 */
@Injectable()
export class MarketOverridesRefresher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('MarketOverrides');
  #source: MarketOverrideSource | undefined;
  #timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly overrides: MarketOverrides,
    private readonly markets: MarketRegistry,
    private readonly contexts: MarketContextFactory,
  ) {}

  /** The settings module's store; set once, before bootstrap. */
  useSource(source: MarketOverrideSource): void {
    this.#source = source;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.#source === undefined) return;
    await this.refreshAll();
    this.#timer = setInterval(() => void this.refreshAll(), OVERRIDES_REFRESH_MS);
    this.#timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.#timer !== undefined) clearInterval(this.#timer);
  }

  async refreshAll(): Promise<void> {
    for (const marketId of this.markets.hostedMarketIds()) {
      const market = this.contexts.forMarket(marketId);
      if (market.ok) await this.refresh(market.value);
    }
  }

  /** Reads one Market's approved changes again; true when it read them. */
  async refresh(market: MarketContext): Promise<boolean> {
    if (this.#source === undefined) return false;
    try {
      this.overrides.set(market.marketId, await this.#source.load(market));
      return true;
    } catch (error) {
      this.logger.error(
        { marketId: market.marketId, err: error },
        'Could not read the setting changes; the last ones read stay in force',
      );
      return false;
    }
  }
}

/**
 * Settings changed at run time over the Market files (package 69). Global: the registry and the
 * service area directory read through {@link MarketOverrides}, and the settings module gives
 * the refresher its store.
 */
@Global()
@Module({
  providers: [
    {
      provide: MarketOverrides,
      inject: [CLOCK, MarketRegistry, ServiceAreaDirectory],
      useFactory: (clock: Clock, markets: MarketRegistry, areas: ServiceAreaDirectory) => {
        const overrides = new MarketOverrides(clock);
        markets.attachOverrides(overrides);
        areas.attachOverrides(overrides);
        return overrides;
      },
    },
    {
      provide: MarketOverridesRefresher,
      inject: [MarketOverrides, MarketRegistry, MarketContextFactory],
      useFactory: (
        overrides: MarketOverrides,
        markets: MarketRegistry,
        contexts: MarketContextFactory,
      ) => new MarketOverridesRefresher(overrides, markets, contexts),
    },
  ],
  exports: [MarketOverrides, MarketOverridesRefresher],
})
export class MarketOverridesModule {}

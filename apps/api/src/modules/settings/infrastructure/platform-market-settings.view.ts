import { ok, type MarketContext, type MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketOverrideSource } from '../../../platform/market-config/market-overrides.module';
import type { MarketOverridesRefresher } from '../../../platform/market-config/market-overrides.module';
import {
  leavesOf,
  readLeaf,
  type MarketOverrides,
  type OverrideEntry,
} from '../../../platform/market-config/market-overrides';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  LeafView,
  MarketSettingsView,
  SectionContext,
  SettingChangeRepository,
} from '../application/ports';
import type { SettingSection, SettingValues } from '../domain/change';

/**
 * {@link MarketSettingsView} over the platform's Market configuration: the files' defaults
 * (`MarketRegistry.defaults`), the values in force (`get`, with the changes this module
 * approved) and the files' own rules for a proposed change (`MarketOverrides.preview`).
 */
export class PlatformMarketSettingsView implements MarketSettingsView {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaDirectory,
    private readonly overrides: MarketOverrides,
    private readonly refresher: MarketOverridesRefresher,
  ) {}

  leaves(marketId: MarketId, section: SettingSection): readonly LeafView[] {
    const defaults = this.markets.defaults(marketId);
    const current = this.markets.get(marketId);
    const defaultAreas = this.areas.defaultsOf(marketId);
    const currentAreas = this.areas.areasOf(marketId);
    return leavesOf(section, defaults, defaultAreas).map((leaf) => ({
      path: leaf.path,
      kind: leaf.kind,
      value: readLeaf(leaf.path, current, currentAreas) ?? null,
      defaultValue: readLeaf(leaf.path, defaults, defaultAreas) ?? null,
    }));
  }

  context(marketId: MarketId): SectionContext {
    const market = this.markets.get(marketId);
    return {
      currency: market.defaultCurrency,
      timeZone: market.timezone,
      taxRateBps: market.tax.defaultRateBps,
      pricesIncludeTax: market.pricesIncludeTax,
      areas: this.areas.defaultsOf(marketId).map((area) => ({
        code: area.code,
        postcodes: this.areas.postcodesOf(marketId, area.code),
      })),
    };
  }

  check(
    marketId: MarketId,
    section: SettingSection,
    values: SettingValues | null,
  ): readonly string[] {
    return this.overrides.preview(
      marketId,
      this.markets.defaults(marketId),
      section,
      values,
      this.areas.defaultsOf(marketId),
    );
  }

  async refresh(market: MarketContext): Promise<void> {
    await this.refresher.refresh(market);
  }
}

/** The approved changes of a Market, read in a read-only unit, for the platform's overlay. */
export class SettingChangeOverrideSource implements MarketOverrideSource {
  constructor(
    private readonly changes: SettingChangeRepository,
    private readonly unitOfWork: UnitOfWork,
  ) {}

  async load(market: MarketContext): Promise<readonly OverrideEntry[]> {
    const read = await this.unitOfWork.run<readonly OverrideEntry[], never>(
      market,
      async () =>
        ok(
          (await this.changes.approved(market)).map((change) => ({
            id: change.id,
            section: change.section,
            values: change.values,
            effectiveFrom: change.effectiveFrom,
            decidedAt: change.decidedAt ?? change.proposedAt,
          })),
        ),
      { readOnly: true },
    );
    return read.ok ? read.value : [];
  }
}

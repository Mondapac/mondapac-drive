import type { Id, MarketContext, MarketId } from '@mondapac-drive/shared-kernel';
import type { ChangeStatus, SettingChange, SettingSection, SettingValues } from '../domain/change';

/**
 * The settings history. Every method runs in the caller's open unit of work and pins the unit's
 * Market; `save` writes at the version read and throws `StaleAggregateError` when another unit
 * changed the row meanwhile. A second pending change of a section is refused by the database
 * (`SettingsPendingClash`).
 */
export interface SettingChangeRepository {
  add(market: MarketContext, change: SettingChange): Promise<void>;
  findById(market: MarketContext, id: Id<'SettingChange'>): Promise<SettingChange | null>;
  save(market: MarketContext, change: SettingChange, readVersion: number): Promise<void>;
  /** Newest first, at most `limit`. */
  list(
    market: MarketContext,
    query: {
      readonly section?: SettingSection;
      readonly status?: ChangeStatus;
      readonly limit: number;
    },
  ): Promise<SettingChange[]>;
  /** Every approved change of a section (or all sections), for the timeline and the overlay. */
  approved(market: MarketContext, section?: SettingSection): Promise<SettingChange[]>;
}

/** Thrown by `add` when the section already has a pending change (the partial unique index). */
export class SettingsPendingClash extends Error {
  override readonly name = 'SettingsPendingClash';
}

/** One leaf of a section as a settings page shows it. */
export interface LeafView {
  readonly path: string;
  readonly kind: 'integer' | 'number' | 'text' | 'boolean' | 'json' | 'list' | 'polygon';
  /** In force now: the file's default, or the change in force. */
  readonly value: unknown;
  /** The Market file's value (undefined when the file has none, as for operating hours). */
  readonly defaultValue: unknown;
}

/** What a page needs besides its values: money and time of the Market, and area postcodes. */
export interface SectionContext {
  readonly currency: string;
  readonly timeZone: string;
  readonly taxRateBps: number;
  readonly pricesIncludeTax: boolean;
  readonly areas: readonly { readonly code: string; readonly postcodes: readonly string[] }[];
}

/**
 * The Market configuration as the platform holds it: the files' defaults, the values in force
 * with the changes made at run time, the rules a change is checked by, and the refresh after
 * a change so this process applies it at once (others within the refresh interval).
 */
export interface MarketSettingsView {
  leaves(marketId: MarketId, section: SettingSection): readonly LeafView[];
  context(marketId: MarketId): SectionContext;
  /** The issues (`path: message`) of a proposed section's values; empty when it is valid. */
  check(
    marketId: MarketId,
    section: SettingSection,
    values: SettingValues | null,
  ): readonly string[];
  refresh(market: MarketContext): Promise<void>;
}

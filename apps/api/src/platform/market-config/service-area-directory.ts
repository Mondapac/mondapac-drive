import type { MarketId } from '@mondapac-drive/shared-kernel';
import { insideBoundary, type LngLat } from './market-overrides';
import { normalisePostcode, type PostcodeInterval } from './postcode-entry';

export { normalisePostcode, type PostcodeInterval };

/** A ServiceArea as the delivery module reads it (marketplace ADR-0005 decision 7). */
export interface ServiceArea {
  readonly code: string;
  readonly deliveryEnabled: boolean;
  /**
   * The boundary drawn on the map (package 69 follow-up, owner decision 2026-12-13): when set, an
   * address must lie inside it as well as in one of the area's postcodes. Null when none.
   */
  readonly boundary?: readonly LngLat[] | null;
}

export interface ServiceAreaDefinition extends ServiceArea {
  /** Digits-only postcodes and ranges. */
  readonly intervals: readonly PostcodeInterval[];
  /** Other postcodes, normalised (see `normalisePostcode`). */
  readonly exact: ReadonlySet<string>;
}

/** Areas taken out of service, or back in, at run time (package 69's `MarketOverrides`). */
export interface AreaOverrides {
  areaEnabled(marketId: MarketId, code: string): boolean | undefined;
  areaBoundary(marketId: MarketId, code: string): readonly LngLat[] | null;
}

/**
 * Which ServiceArea a postcode falls in (ADR-0005 decision 7). Read-only and built once at
 * boot from `config/service-areas/`; an area does not own a time zone. There is no default:
 * a postcode no area lists, a Market with no areas and a Market this Region Stack does not
 * host all answer `undefined`, so a caller treats the address as outside every area.
 */
export class ServiceAreaDirectory {
  #overrides: AreaOverrides | undefined;

  constructor(
    private readonly areasByMarket: ReadonlyMap<MarketId, readonly ServiceAreaDefinition[]>,
  ) {}

  /** An area taken out of service, or back in, at run time (package 69). Attached once, at boot. */
  attachOverrides(overrides: AreaOverrides): void {
    this.#overrides = overrides;
  }

  #enabled(marketId: MarketId, area: ServiceAreaDefinition): boolean {
    return this.#overrides?.areaEnabled(marketId, area.code) ?? area.deliveryEnabled;
  }

  areaFor(marketId: MarketId, postcode: string): ServiceArea | undefined {
    if (typeof postcode !== 'string') return undefined;
    const normalised = normalisePostcode(postcode);
    // Config is ASCII only; case folding must not turn other characters into a match (ß, ſ).
    if (normalised === '' || /[^\x21-\x7e]/u.test(normalised)) return undefined;
    const digits = /^\d{1,10}$/u.test(normalised) ? Number(normalised) : undefined;
    for (const area of this.areasByMarket.get(marketId) ?? []) {
      const found =
        area.exact.has(normalised) ||
        (digits !== undefined &&
          area.intervals.some(
            (interval) =>
              interval.length === normalised.length &&
              interval.low <= digits &&
              digits <= interval.high,
          ));
      if (found) {
        return {
          code: area.code,
          deliveryEnabled: this.#enabled(marketId, area),
        };
      }
    }
    return undefined;
  }

  /** Every area of a Market, for admin lists and filters. Empty for an unknown Market. */
  areasOf(marketId: MarketId): readonly ServiceArea[] {
    return (this.areasByMarket.get(marketId) ?? []).map((area) => ({
      code: area.code,
      deliveryEnabled: this.#enabled(marketId, area),
      boundary: this.boundaryOf(marketId, area.code),
    }));
  }

  /** The boundary drawn for an area and in force now, or null when none is drawn. */
  boundaryOf(marketId: MarketId, code: string): readonly LngLat[] | null {
    return this.#overrides?.areaBoundary(marketId, code) ?? null;
  }

  /**
   * Whether a point is served by an area's boundary: always when no boundary is drawn (the
   * postcodes decide alone), else only inside it.
   */
  covers(marketId: MarketId, code: string, point: { lat: number; lng: number }): boolean {
    const boundary = this.boundaryOf(marketId, code);
    return boundary === null || insideBoundary([point.lng, point.lat], boundary);
  }

  /** Every area of a Market as the file sets it, without changes made at run time. */
  defaultsOf(marketId: MarketId): readonly ServiceArea[] {
    return (this.areasByMarket.get(marketId) ?? []).map(({ code, deliveryEnabled }) => ({
      code,
      deliveryEnabled,
    }));
  }

  /** The postcodes an area covers, as entries such as `4000-4179` or `SW1A1AA` (normalised; admin pages). */
  postcodesOf(marketId: MarketId, code: string): readonly string[] {
    const area = (this.areasByMarket.get(marketId) ?? []).find((item) => item.code === code);
    if (area === undefined) return [];
    const pad = (value: number, length: number) => String(value).padStart(length, '0');
    return [
      ...area.intervals.map((interval) =>
        interval.low === interval.high
          ? pad(interval.low, interval.length)
          : `${pad(interval.low, interval.length)}-${pad(interval.high, interval.length)}`,
      ),
      ...area.exact,
    ];
  }
}

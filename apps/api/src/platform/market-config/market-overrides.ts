import { Logger } from '@nestjs/common';
import { Temporal, type Clock, type MarketId } from '@mondapac-drive/shared-kernel';
import { checkMarketConfig, type MarketConfig } from './market-config';

// Settings changed at run time (package 69): versioned per-Market values over the defaults of
// `config/markets/<CODE>.json` and `config/service-areas/<CODE>.json`. The files stay the
// default and the test fixture; the settings module stores each change with who proposed and
// approved it and from when it applies, and hands the approved ones to this class. Only the
// leaves listed here can change at run time, and a configuration with a changed value is
// validated by the file's own rules before any module reads it.

/** The groups of settings the panel edits, one page each. */
export const SETTING_SECTIONS = [
  'rate-card',
  'dispatch-rules',
  'service-level',
  'scheduling',
  'operating-hours',
  'recipient-texts',
  'service-areas',
] as const;
export type SettingSection = (typeof SETTING_SECTIONS)[number];

/** The prices merchants pay: a change takes a second admin's approval. */
export const PRICE_SECTIONS: ReadonlySet<SettingSection> = new Set(['rate-card']);

/** What one leaf holds. `json` is a whole object, checked by the Market file's schema. */
export type LeafKind = 'integer' | 'number' | 'text' | 'boolean' | 'json';

export interface SettingLeaf {
  /** Dotted path in the Market configuration, or `areas.<code>.deliveryEnabled`. */
  readonly path: string;
  readonly kind: LeafKind;
}

/** An area as the settings read it (the service area directory's `ServiceArea`). */
export interface ServiceArea {
  readonly code: string;
  readonly deliveryEnabled: boolean;
}

/** One approved change of a section: its values replace the defaults from `effectiveFrom`. */
export interface OverrideEntry {
  readonly id: string;
  readonly section: SettingSection;
  /** Leaf path to value; null puts the whole section back to the file's defaults. */
  readonly values: Readonly<Record<string, unknown>> | null;
  readonly effectiveFrom: Temporal.Instant;
  /** When it was approved: of two changes with the same start, the later approval wins. */
  readonly decidedAt: Temporal.Instant;
}

/** Start, then approval, then id order: the last of a section that started is in force. */
export function compareEntries(a: OverrideEntry, b: OverrideEntry): number {
  return (
    Temporal.Instant.compare(a.effectiveFrom, b.effectiveFrom) ||
    Temporal.Instant.compare(a.decidedAt, b.decidedAt) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

const DISPATCH_LEAVES = [
  'offerTimeoutSeconds',
  'waveSize',
  'maxRounds',
  'searchRadiusMetres',
  'candidateLimit',
  'scheduledLeadMinutes',
  'onDemandTargetMinutes',
] as const;

const SMS_KINDS = ['booked', 'on_the_way', 'delivered', 'failed'] as const;

/** The leaves of a section in this Market, in the order the panel shows them. */
export function leavesOf(
  section: SettingSection,
  config: MarketConfig,
  areas: readonly ServiceArea[],
): readonly SettingLeaf[] {
  const integer = (path: string): SettingLeaf => ({ path, kind: 'integer' });
  switch (section) {
    case 'rate-card':
      return [
        ...Object.keys(config.delivery.rateCard.vehicles).flatMap((vehicle) => [
          integer(`delivery.rateCard.vehicles.${vehicle}.baseFee`),
          integer(`delivery.rateCard.vehicles.${vehicle}.perKm`),
        ]),
        integer('delivery.rateCard.coldChainSurcharge.ambient'),
        integer('delivery.rateCard.coldChainSurcharge.chilled'),
        integer('delivery.rateCard.coldChainSurcharge.frozen'),
        integer('delivery.rateCard.scheduledDiscountBps'),
      ];
    case 'dispatch-rules':
      return DISPATCH_LEAVES.map((leaf) => integer(`dispatch.${leaf}`));
    case 'service-level':
      return [
        integer('delivery.promise.onDemandMinutes'),
        integer('delivery.serviceLevel.onDemandMinutes'),
        { path: 'delivery.serviceLevel.onTimeTargetPercent', kind: 'number' },
      ];
    case 'scheduling':
      return [
        integer('delivery.scheduling.minLeadMinutes'),
        integer('delivery.scheduling.maxDaysAhead'),
        integer('delivery.scheduling.minWindowMinutes'),
      ];
    case 'operating-hours':
      return [{ path: 'delivery.operatingHours', kind: 'json' }];
    case 'recipient-texts':
      return SMS_KINDS.map((kind) => ({
        path: `notifications.sms.templates.${kind}`,
        kind: 'text' as const,
      }));
    case 'service-areas':
      return areas.map((area) => ({
        path: `areas.${area.code}.deliveryEnabled`,
        kind: 'boolean' as const,
      }));
  }
}

const parts = (path: string): string[] => path.split('.');

/** A leaf's value in a configuration (or the areas), undefined when absent. */
export function readLeaf(
  path: string,
  config: MarketConfig,
  areas: readonly ServiceArea[],
): unknown {
  const steps = parts(path);
  if (steps[0] === 'areas') {
    return areas.find((area) => area.code === steps[1])?.deliveryEnabled;
  }
  let node: unknown = config;
  for (const step of steps) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, step)) return undefined;
    node = (node as Record<string, unknown>)[step];
  }
  return node;
}

const UNSAFE_STEPS = new Set(['__proto__', 'constructor', 'prototype']);

/** Sets a leaf in a mutable copy; the parent objects exist for every leaf of {@link leavesOf}. */
function writeLeaf(target: Record<string, unknown>, path: string, value: unknown): void {
  const steps = parts(path);
  // Defence in depth: stored paths are whitelisted (checkLeaves), but a row written past the
  // API must never reach an object's prototype.
  if (steps.some((step) => UNSAFE_STEPS.has(step))) return;
  const last = steps.pop()!;
  let node = target;
  for (const step of steps) {
    if (!Object.hasOwn(node, step)) return;
    const next = node[step];
    if (typeof next !== 'object' || next === null) return;
    node = next as Record<string, unknown>;
  }
  if (value === null && last === 'operatingHours') {
    delete node[last];
    return;
  }
  node[last] = value;
}

function kindHolds(kind: LeafKind, value: unknown): boolean {
  switch (kind) {
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'text':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'json':
      return value === null || (typeof value === 'object' && !Array.isArray(value));
  }
}

/**
 * Checks a section's values by their leaves only (unknown leaf, wrong kind). The Market file's
 * rules (ranges, placeholders) are checked by {@link MarketOverrides.preview}. Answers issues as
 * `path: message`, never values.
 */
export function checkLeaves(
  section: SettingSection,
  values: Readonly<Record<string, unknown>>,
  config: MarketConfig,
  areas: readonly ServiceArea[],
): readonly string[] {
  const leaves = new Map(leavesOf(section, config, areas).map((leaf) => [leaf.path, leaf.kind]));
  const issues: string[] = [];
  for (const [path, value] of Object.entries(values)) {
    const kind = leaves.get(path);
    if (kind === undefined) issues.push(`${path}: not a setting of ${section}`);
    else if (!kindHolds(kind, value)) issues.push(`${path}: must be ${kind}`);
  }
  return issues.slice(0, 20);
}

interface Applied {
  readonly signature: string;
  readonly config: MarketConfig;
}

/**
 * The approved changes of every hosted Market, kept in memory and refreshed by
 * `MarketOverridesRefresher`, and the configuration they make. `MarketRegistry.get` and the
 * service area directory read through it, so every module sees a change without a deploy, from
 * its `effectiveFrom` on. The merged configuration is cached until the set of changes in force
 * changes. A section whose changed values break the file's rules (which the settings module
 * refuses before storing) is left at its defaults and logged, never half applied.
 */
export class MarketOverrides {
  private readonly logger = new Logger('MarketOverrides');
  readonly #entries = new Map<MarketId, readonly OverrideEntry[]>();
  readonly #applied = new Map<MarketId, Applied>();

  constructor(private readonly clock: Clock) {}

  /** Replaces a Market's approved changes (any order). */
  set(marketId: MarketId, entries: readonly OverrideEntry[]): void {
    this.#entries.set(marketId, [...entries].sort(compareEntries));
  }

  /** The change in force of each section now: the latest that started. */
  inForce(marketId: MarketId): ReadonlyMap<SettingSection, OverrideEntry> {
    const now = this.clock.now().epochNanoseconds;
    const current = new Map<SettingSection, OverrideEntry>();
    for (const entry of this.#entries.get(marketId) ?? []) {
      if (entry.effectiveFrom.epochNanoseconds <= now) current.set(entry.section, entry);
    }
    return current;
  }

  /** The configuration in force: the defaults with every section's change in force applied. */
  apply(marketId: MarketId, defaults: MarketConfig): MarketConfig {
    const current = this.inForce(marketId);
    const sections = [...current.values()].filter(
      (entry) => entry.section !== 'service-areas' && entry.values !== null,
    );
    if (sections.length === 0) return defaults;
    const signature = sections.map((entry) => entry.id).join(',');
    const cached = this.#applied.get(marketId);
    if (cached?.signature === signature) return cached.config;
    let config = defaults;
    for (const entry of sections) {
      // A stored row is checked again, leaf by leaf, before it touches the configuration.
      const leafIssues = checkLeaves(entry.section, entry.values!, defaults, []);
      const next =
        leafIssues.length > 0
          ? ({ ok: false, issues: leafIssues } as const)
          : withSection(config, entry.values!);
      if (next.ok) config = next.config;
      else {
        this.logger.error(
          { marketId, section: entry.section, changeId: entry.id, issues: next.issues },
          'A setting change breaks the Market rules; its section keeps the defaults',
        );
      }
    }
    this.#applied.set(marketId, { signature, config });
    return config;
  }

  /** Whether an area takes deliveries now: its change in force, else undefined (the file). */
  areaEnabled(marketId: MarketId, code: string): boolean | undefined {
    const value =
      this.inForce(marketId).get('service-areas')?.values?.[`areas.${code}.deliveryEnabled`];
    return typeof value === 'boolean' ? value : undefined;
  }

  /**
   * The configuration a proposed change of one section would make over the changes in force
   * now, checked by the file's rules: its issues as `path: message`, or none.
   */
  preview(
    marketId: MarketId,
    defaults: MarketConfig,
    section: SettingSection,
    values: Readonly<Record<string, unknown>> | null,
    areas: readonly ServiceArea[],
  ): readonly string[] {
    if (values === null) return [];
    const leafIssues = checkLeaves(section, values, defaults, areas);
    if (leafIssues.length > 0) return leafIssues;
    if (section === 'service-areas') return [];
    const others = [...this.inForce(marketId).values()].filter(
      (entry) =>
        entry.section !== section && entry.section !== 'service-areas' && entry.values !== null,
    );
    let config = defaults;
    for (const entry of others) {
      const next = withSection(config, entry.values!);
      if (next.ok) config = next.config;
    }
    const checked = withSection(config, values);
    return checked.ok ? [] : checked.issues;
  }
}

function withSection(
  config: MarketConfig,
  values: Readonly<Record<string, unknown>>,
): ReturnType<typeof checkMarketConfig> {
  const copy = structuredClone(config) as unknown as Record<string, unknown>;
  for (const [path, value] of Object.entries(values)) {
    if (!path.startsWith('areas.')) writeLeaf(copy, path, value);
  }
  return checkMarketConfig(copy);
}

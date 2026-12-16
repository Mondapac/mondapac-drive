// The structured leaves of the Smart dispatch page (package 80): travel time, cold chain,
// escalation, decline reasons, the mode per area and the mode by time. Each editor holds text
// (what the admin typed); `smartValue` turns it back into the API's value, or undefined when it
// breaks a rule. The API checks every rule again; these are the same rules, for early feedback.

export const MODES = ['automatic', 'assisted', 'manual'] as const;
export const ETA_SOURCES = ['straight', 'osrm', 'hybrid', 'google'] as const;
export const DECLINE_REASONS = [
  'vehicle-problem',
  'safety-concern',
  'on-break',
  'cannot-carry',
  'other',
] as const;
/** The most mode windows (the Market file's rule). */
export const MAX_MODE_WINDOWS = 20;
/** ISO weekdays: 1 Monday .. 7 Sunday. */
export const ISO_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
/** The keys of `settings.day.<key>` for each ISO weekday. */
export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export const SMART_PATHS = {
  eta: 'dispatch.smart.eta',
  coldChain: 'dispatch.smart.coldChain',
  escalation: 'dispatch.smart.escalation',
  declineReasons: 'dispatch.smart.declineReasons',
  areaModes: 'dispatch.smart.areaModes',
  windows: 'dispatch.smart.windows',
} as const;

/** The id (for messages) of each structured leaf, by path. */
export const SMART_IDS: Readonly<Record<string, string>> = {
  [SMART_PATHS.eta]: 'eta',
  [SMART_PATHS.coldChain]: 'cold-chain',
  [SMART_PATHS.escalation]: 'escalation',
  [SMART_PATHS.declineReasons]: 'reasons',
  [SMART_PATHS.areaModes]: 'area-modes',
  [SMART_PATHS.windows]: 'windows',
};

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const AREA_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

type Obj = Readonly<Record<string, unknown>>;
const obj = (value: unknown): Obj =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {};
const text = (value: unknown): string => (typeof value === 'number' ? String(value) : '');
const flag = (value: unknown): boolean => value === true;

/** A whole number in `min..max` from typed text, or undefined. */
export function whole(typed: string, min: number, max: number): number | undefined {
  if (!/^\d{1,9}$/u.test(typed.trim())) return undefined;
  const value = Number(typed.trim());
  return value >= min && value <= max ? value : undefined;
}

/** A number with at most two decimals in `min..max` from typed text, or undefined. */
export function decimal(typed: string, min: number, max: number): number | undefined {
  if (!/^\d{1,3}(?:\.\d{1,2})?$/u.test(typed.trim())) return undefined;
  const value = Number(typed.trim());
  return value >= min && value <= max ? value : undefined;
}

/** Compares two API values whatever their key order. */
export function sameValue(a: unknown, b: unknown): boolean {
  const canon = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canon)
      : value !== null && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value as Obj)
              .sort(([x], [y]) => x.localeCompare(y))
              .map(([key, item]) => [key, canon(item)]),
          )
        : (value ?? null);
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

export interface EtaState {
  readonly source: string;
  readonly topK: string;
  readonly googleTop: string;
  readonly googleMonthlyCap: string;
}
export interface ColdState {
  readonly priority: boolean;
  readonly chilled: string;
  readonly frozen: string;
}
export interface RadiusStep {
  readonly enabled: boolean;
  readonly fromRound: string;
  readonly factor: string;
}
export interface WaveStep {
  readonly enabled: boolean;
  readonly fromRound: string;
  readonly size: string;
}
export interface EscalationState {
  readonly radius: RadiusStep;
  readonly wave: WaveStep;
}
export interface ModeWindow {
  readonly days: readonly number[];
  readonly start: string;
  readonly end: string;
  readonly mode: string;
  /** Empty: the whole Market. */
  readonly areas: readonly string[];
}
export interface SmartState {
  readonly eta: EtaState;
  readonly cold: ColdState;
  readonly escalation: EscalationState;
  readonly reasons: readonly string[];
  /** Area code to mode; an area not here follows the Market. */
  readonly areaModes: Readonly<Record<string, string>>;
  readonly windows: readonly ModeWindow[];
}

export function etaFrom(value: unknown): EtaState {
  const v = obj(value);
  return {
    source: typeof v['source'] === 'string' ? v['source'] : '',
    topK: text(v['topK']),
    googleTop: text(v['googleTop']),
    googleMonthlyCap: text(v['googleMonthlyCap']),
  };
}

export function etaValue(state: EtaState): Obj | undefined {
  const topK = whole(state.topK, 1, 25);
  const googleTop = whole(state.googleTop, 0, 10);
  const googleMonthlyCap = whole(state.googleMonthlyCap, 0, 1_000_000);
  if (!(ETA_SOURCES as readonly string[]).includes(state.source)) return undefined;
  if (topK === undefined || googleTop === undefined || googleMonthlyCap === undefined) {
    return undefined;
  }
  return { source: state.source, topK, googleTop, googleMonthlyCap };
}

export function coldFrom(value: unknown): ColdState {
  const v = obj(value);
  const max = obj(v['maxMinutes']);
  return {
    priority: flag(v['priority']),
    chilled: text(max['chilled']),
    frozen: text(max['frozen']),
  };
}

export function coldValue(state: ColdState): Obj | undefined {
  const chilled = whole(state.chilled, 0, 600);
  const frozen = whole(state.frozen, 0, 600);
  if (chilled === undefined || frozen === undefined) return undefined;
  return { priority: state.priority, maxMinutes: { chilled, frozen } };
}

export function escalationFrom(value: unknown): EscalationState {
  const v = obj(value);
  const radius = obj(v['radius']);
  const wave = obj(v['wave']);
  return {
    radius: {
      enabled: flag(radius['enabled']),
      fromRound: text(radius['fromRound']),
      factor: text(radius['factor']),
    },
    wave: {
      enabled: flag(wave['enabled']),
      fromRound: text(wave['fromRound']),
      size: text(wave['size']),
    },
  };
}

export function escalationValue(state: EscalationState): Obj | undefined {
  const radiusRound = whole(state.radius.fromRound, 2, 50);
  const factor = decimal(state.radius.factor, 1, 3);
  const waveRound = whole(state.wave.fromRound, 2, 50);
  const size = whole(state.wave.size, 1, 20);
  if (
    radiusRound === undefined ||
    factor === undefined ||
    waveRound === undefined ||
    size === undefined
  ) {
    return undefined;
  }
  return {
    radius: { enabled: state.radius.enabled, fromRound: radiusRound, factor },
    wave: { enabled: state.wave.enabled, fromRound: waveRound, size },
  };
}

export function reasonsFrom(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return DECLINE_REASONS.filter((reason) => (value as unknown[]).includes(reason));
}

/** The reasons in the list's order, or undefined when none is ticked. */
export function reasonsValue(reasons: readonly string[]): readonly string[] | undefined {
  const kept = DECLINE_REASONS.filter((reason) => reasons.includes(reason));
  return kept.length === 0 ? undefined : kept;
}

export function areaModesFrom(value: unknown): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(obj(value)).filter(
      ([code, mode]) =>
        AREA_CODE.test(code) &&
        typeof mode === 'string' &&
        (MODES as readonly string[]).includes(mode),
    ),
  ) as Record<string, string>;
}

/** Only the areas with their own mode; an unset area follows the Market. */
export function areaModesValue(modes: Readonly<Record<string, string>>): Obj | undefined {
  const entries = Object.entries(modes).filter(([, mode]) => mode !== '');
  if (entries.length > 200) return undefined;
  if (
    entries.some(
      ([code, mode]) => !AREA_CODE.test(code) || !(MODES as readonly string[]).includes(mode),
    )
  ) {
    return undefined;
  }
  return Object.fromEntries(entries);
}

export function windowsFrom(value: unknown): readonly ModeWindow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const row = obj(item);
    if (typeof row['start'] !== 'string' || typeof row['end'] !== 'string') return [];
    const days = Array.isArray(row['days'])
      ? ISO_DAYS.filter((day) => (row['days'] as unknown[]).includes(day))
      : [];
    const areas = Array.isArray(row['areas'])
      ? (row['areas'] as unknown[]).filter((area): area is string => typeof area === 'string')
      : [];
    return [
      {
        days,
        start: row['start'],
        end: row['end'],
        mode: typeof row['mode'] === 'string' ? row['mode'] : '',
        areas,
      },
    ];
  });
}

/**
 * The API value, or undefined when a window has no day, a bad time, ends before it starts, has
 * no mode, names an area twice, or there are more than 20. The first matching window wins, so
 * the order is kept.
 */
export function windowsValue(rows: readonly ModeWindow[]): readonly Obj[] | undefined {
  if (rows.length > MAX_MODE_WINDOWS) return undefined;
  const out: Obj[] = [];
  for (const row of rows) {
    if (row.days.length === 0 || new Set(row.days).size !== row.days.length) return undefined;
    if (!TIME.test(row.start) || !TIME.test(row.end) || row.start >= row.end) return undefined;
    if (!(MODES as readonly string[]).includes(row.mode)) return undefined;
    if (row.areas.length > 50 || new Set(row.areas).size !== row.areas.length) return undefined;
    if (row.areas.some((area) => !AREA_CODE.test(area))) return undefined;
    out.push({
      days: ISO_DAYS.filter((day) => row.days.includes(day)),
      start: row.start,
      end: row.end,
      mode: row.mode,
      ...(row.areas.length === 0 ? {} : { areas: row.areas }),
    });
  }
  return out;
}

/** The editors' state from a reader of leaf values (the values in force, or the defaults). */
export function smartFrom(read: (path: string) => unknown): SmartState {
  return {
    eta: etaFrom(read(SMART_PATHS.eta)),
    cold: coldFrom(read(SMART_PATHS.coldChain)),
    escalation: escalationFrom(read(SMART_PATHS.escalation)),
    reasons: reasonsFrom(read(SMART_PATHS.declineReasons)),
    areaModes: areaModesFrom(read(SMART_PATHS.areaModes)),
    windows: windowsFrom(read(SMART_PATHS.windows)),
  };
}

/** The API value of one structured leaf, or undefined when its editor breaks a rule. */
export function smartValue(state: SmartState, path: string): unknown {
  switch (path) {
    case SMART_PATHS.eta:
      return etaValue(state.eta);
    case SMART_PATHS.coldChain:
      return coldValue(state.cold);
    case SMART_PATHS.escalation:
      return escalationValue(state.escalation);
    case SMART_PATHS.declineReasons:
      return reasonsValue(state.reasons);
    case SMART_PATHS.areaModes:
      return areaModesValue(state.areaModes);
    case SMART_PATHS.windows:
      return windowsValue(state.windows);
    default:
      return undefined;
  }
}

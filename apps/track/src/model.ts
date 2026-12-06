// What the API's tracking link answers (GET /tracking/links/:token) and the pure rules the page
// draws from it: the timeline, the ETA window and how fresh a position is. No browser or server
// API here, so every rule is tested on its own.

/** The shape of a tracking token: 32 random bytes, base64url (the API checks the same). */
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const RUNNING_PHASES = [
  'awaiting_courier',
  'heading_to_pickup',
  'on_the_way',
  'arriving',
] as const;
export const FINAL_PHASES = ['delivered', 'not_delivered', 'cancelled'] as const;
export type RunningPhase = (typeof RUNNING_PHASES)[number];
export type FinalPhase = (typeof FINAL_PHASES)[number];
export type Phase = RunningPhase | FinalPhase;

export interface CourierDot {
  readonly lat: number;
  readonly lng: number;
  /** ISO instant of the reading. */
  readonly recordedAt: string;
}

/** One answer of the tracking link. Every field but the phase and support number is optional. */
export interface TrackingView {
  readonly phase: Phase;
  readonly reference?: string;
  readonly courierFirstName?: string;
  readonly vehicle?: string;
  readonly etaSeconds?: number;
  readonly courier?: CourierDot;
  readonly supportPhone: string;
  readonly pinDigits?: number;
}

const PHASES: ReadonlySet<string> = new Set([...RUNNING_PHASES, ...FINAL_PHASES]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** A non-empty string of at most `max` code points (as the API counts them). */
const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.length > 0 && [...value].length <= max ? value : undefined;
const finite = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : undefined;

/**
 * Reads an answer of the API, keeping only the known fields, so nothing else the API might add
 * reaches the page. Undefined when the answer is not a tracking view.
 */
export function readView(raw: unknown): TrackingView | undefined {
  if (!isRecord(raw) || typeof raw['phase'] !== 'string' || !PHASES.has(raw['phase'])) {
    return undefined;
  }
  const supportPhone = text(raw['supportPhone'], 20);
  if (supportPhone === undefined || !/^\+[1-9][0-9]{6,14}$/.test(supportPhone)) return undefined;
  const courier = raw['courier'];
  const lat = isRecord(courier) ? finite(courier['lat'], -90, 90) : undefined;
  const lng = isRecord(courier) ? finite(courier['lng'], -180, 180) : undefined;
  const recordedAt = isRecord(courier) ? text(courier['recordedAt'], 40) : undefined;
  const optional = {
    reference: text(raw['reference'], 128),
    courierFirstName: text(raw['courierFirstName'], 24),
    vehicle: text(raw['vehicle'], 16),
    etaSeconds: finite(raw['etaSeconds'], 0, 86_400),
    pinDigits: finite(raw['pinDigits'], 4, 8),
    courier:
      lat !== undefined && lng !== undefined && recordedAt !== undefined
        ? { lat, lng, recordedAt }
        : undefined,
  };
  return {
    phase: raw['phase'] as Phase,
    supportPhone,
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)),
  };
}

export function isFinal(phase: Phase): phase is FinalPhase {
  return (FINAL_PHASES as readonly string[]).includes(phase);
}

export const STEPS = ['booked', 'assigned', 'picked_up', 'arriving', 'delivered'] as const;
export type Step = (typeof STEPS)[number];
export type StepState = 'done' | 'current' | 'upcoming';

const CURRENT_STEP: Readonly<Record<RunningPhase | 'delivered', number>> = {
  awaiting_courier: 0,
  heading_to_pickup: 1,
  on_the_way: 2,
  arriving: 3,
  delivered: 4,
};

/**
 * The status timeline of a running or delivered delivery: every step before the phase is done,
 * the phase's own step is current (delivered is done). A delivery that was not delivered or was
 * cancelled has no timeline; the page shows the outcome instead.
 */
export function timeline(phase: Phase): readonly { step: Step; state: StepState }[] | undefined {
  if (phase === 'not_delivered' || phase === 'cancelled') return undefined;
  const current = CURRENT_STEP[phase];
  return STEPS.map((step, index) => ({
    step,
    state:
      index < current || phase === 'delivered'
        ? 'done'
        : index === current
          ? 'current'
          : 'upcoming',
  }));
}

const FIVE_MINUTES = 5 * 60_000;

/**
 * The arrival window shown for an ETA: from the estimate rounded down to five minutes, ten
 * minutes wide, or a quarter of the remaining time when that is longer (an estimate far ahead is
 * less sure). Times in epoch milliseconds.
 */
export function etaWindow(nowMs: number, etaSeconds: number): { from: number; to: number } {
  const arrival = nowMs + etaSeconds * 1000;
  const from = Math.max(nowMs, Math.floor(arrival / FIVE_MINUTES) * FIVE_MINUTES);
  const width = Math.max(
    2 * FIVE_MINUTES,
    Math.ceil((etaSeconds * 250) / FIVE_MINUTES) * FIVE_MINUTES,
  );
  return { from, to: from + width };
}

/** A position older than this is shown as "last seen", not live. */
export const STALE_AFTER_MS = 2 * 60_000;

export function isStale(nowMs: number, recordedAt: string): boolean {
  const at = Date.parse(recordedAt);
  return Number.isNaN(at) || nowMs - at > STALE_AFTER_MS;
}

import { Temporal } from '@mondapac-drive/shared-kernel';

// Fraud and integrity signals (handoff 99). A signal is a fact worth a human look, never a
// verdict: nothing here penalises a courier (handoff 89 rule 5, Fair Work). Every signal has its
// own switch in the Market's settings (`integrity` section): off (not recorded), shadow
// (recorded for tuning, opens no case) or on (goes to the review queue), and its own score.

export const SIGNAL_KINDS = [
  /** The device reported readings from a mock-location provider (Android `isMocked`). */
  'mock-location',
  /** The device looks rooted or jailbroken (a hint only: many honest phones are). */
  'device-tampered',
  /** Two consecutive points of a trail need a speed no vehicle reaches. */
  'impossible-speed',
  /** "Delivered" was tapped far from the drop-off. */
  'far-drop-off',
  /** "Delivered" was tapped while moving: no stop near the drop-off before it. */
  'no-stop',
  /** One app install signed in as two or more couriers. */
  'shared-device',
  /** One courier signed in from more app installs than the Market allows in a window. */
  'account-sharing',
  /** The courier declined offers of jobs and then took them once a pay boost was added. */
  'boost-abuse',
  /** Tips that look arranged (waits for recipient tips, package 95; off until then). */
  'tip-abuse',
  /** Failed ("not delivered") deliveries pile up at one drop-off address. */
  'repeated-not-delivered',
] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export const SIGNAL_MODES = ['off', 'shadow', 'on'] as const;
export type SignalMode = (typeof SIGNAL_MODES)[number];

export function isSignalKind(value: unknown): value is SignalKind {
  return (SIGNAL_KINDS as readonly unknown[]).includes(value);
}

export interface SignalSwitch {
  readonly mode: SignalMode;
  /** What the signal adds to its case's score, 0 to 100. */
  readonly score: number;
}

/** The Market's integrity settings (config `integrity`, panel Settings > Integrity). */
export interface IntegritySettings {
  readonly signals: Readonly<Record<SignalKind, SignalSwitch>>;
  /** Mock readings one report must hold to raise `mock-location`. */
  readonly mockMinReadings: number;
  /** Fastest believable speed between two trail points, km/h. */
  readonly maxSpeedKmh: number;
  /** Shortest gap between two points the speed check trusts, seconds (GPS jitter). */
  readonly speedMinSeconds: number;
  /** Farthest "delivered" may be tapped from the drop-off, metres. */
  readonly dropOffMaxMetres: number;
  /** How long the courier must stay near the drop-off before "delivered", seconds. */
  readonly stopMinSeconds: number;
  /** How near counts as "near", metres. */
  readonly stopRadiusMetres: number;
  /** How far back before "delivered" the stop and distance checks look, minutes. */
  readonly lookbackMinutes: number;
  /** The window of the device checks, hours. */
  readonly deviceWindowHours: number;
  /** App installs one courier may use in that window. */
  readonly maxDevicesPerCourier: number;
  readonly boostWindowDays: number;
  readonly boostMinCount: number;
  readonly tipWindowDays: number;
  readonly tipMinCount: number;
  readonly notDeliveredWindowDays: number;
  readonly notDeliveredMinCount: number;
  /** A signal of the same kind about the same thing is raised once in this many hours. */
  readonly repeatHours: number;
  /** A case at or above this score shows as high priority. */
  readonly highScore: number;
  /** How long "require photo proof" lasts, days. */
  readonly photoProofDays: number;
  /** Signals, observations and decided cases are deleted after this many days. */
  readonly retentionDays: number;
}

/** What a detector found: the kind, the evidence (numbers and codes only) and its subject. */
export interface Finding {
  readonly kind: SignalKind;
  /** Plain numbers, counts and codes: never a name, phone, address or coordinate. */
  readonly evidence: Readonly<Record<string, number | string | boolean>>;
  /**
   * What the signal is about besides the courier, for "raise once": a delivery id, or a keyed
   * hash of a device or an address.
   */
  readonly subject: string;
  readonly deliveryId?: string;
}

/** What a finding becomes under the Market's switch: nothing, a shadow signal or a live one. */
export function modeOf(settings: IntegritySettings, kind: SignalKind): SignalMode {
  return settings.signals[kind].mode;
}

export function scoreOf(settings: IntegritySettings, kind: SignalKind): number {
  return settings.signals[kind].score;
}

// ---- Geometry ---------------------------------------------------------------------------

export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

const EARTH_METRES = 6_371_008.8;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in metres. */
export function metresBetween(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_METRES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** One point of a courier's trail. */
export interface TrailPoint {
  readonly point: LatLng;
  readonly accuracyMetres: number;
  readonly at: Temporal.Instant;
}

const seconds = (from: Temporal.Instant, to: Temporal.Instant) =>
  (to.epochMilliseconds - from.epochMilliseconds) / 1000;

const byTime = (trail: readonly TrailPoint[]) =>
  [...trail].sort((a, b) => Temporal.Instant.compare(a.at, b.at));

// ---- Detectors over a delivered delivery's trail -------------------------------------------

/**
 * The fastest jump between consecutive points at least `speedMinSeconds` apart, after taking off
 * both points' accuracy (a poor fix does not make a fast courier). A jump above `maxSpeedKmh`
 * is an `impossible-speed` finding.
 */
export function impossibleSpeed(
  settings: IntegritySettings,
  trail: readonly TrailPoint[],
  deliveryId: string,
): Finding | undefined {
  const points = byTime(trail);
  let worst: { kmh: number; metres: number; seconds: number } | undefined;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const gap = seconds(a.at, b.at);
    if (gap < settings.speedMinSeconds) continue;
    const metres = Math.max(
      0,
      metresBetween(a.point, b.point) - a.accuracyMetres - b.accuracyMetres,
    );
    const kmh = (metres / gap) * 3.6;
    if (worst === undefined || kmh > worst.kmh) worst = { kmh, metres, seconds: gap };
  }
  if (worst === undefined || worst.kmh <= settings.maxSpeedKmh) return undefined;
  return {
    kind: 'impossible-speed',
    subject: deliveryId,
    deliveryId,
    evidence: {
      kmh: Math.round(worst.kmh),
      metres: Math.round(worst.metres),
      seconds: Math.round(worst.seconds),
      limitKmh: settings.maxSpeedKmh,
    },
  };
}

/** The trail's points in the look-back before `deliveredAt` (inclusive). */
function lookback(
  settings: IntegritySettings,
  trail: readonly TrailPoint[],
  deliveredAt: Temporal.Instant,
): TrailPoint[] {
  const from = deliveredAt.subtract({ minutes: settings.lookbackMinutes });
  return byTime(trail).filter(
    (p) =>
      Temporal.Instant.compare(p.at, from) >= 0 && Temporal.Instant.compare(p.at, deliveredAt) <= 0,
  );
}

/**
 * Where the courier was when they tapped "delivered": the last point of the look-back. Farther
 * than `dropOffMaxMetres` (plus the point's accuracy) from the drop-off is a `far-drop-off`
 * finding. No point in the look-back: nothing is known, nothing is raised.
 */
export function farDropOff(
  settings: IntegritySettings,
  trail: readonly TrailPoint[],
  dropoff: LatLng,
  deliveredAt: Temporal.Instant,
  deliveryId: string,
): Finding | undefined {
  const last = lookback(settings, trail, deliveredAt).at(-1);
  if (last === undefined) return undefined;
  const metres = metresBetween(last.point, dropoff);
  if (metres <= settings.dropOffMaxMetres + last.accuracyMetres) return undefined;
  return {
    kind: 'far-drop-off',
    subject: deliveryId,
    deliveryId,
    evidence: {
      metres: Math.round(metres),
      limitMetres: settings.dropOffMaxMetres,
      accuracyMetres: Math.round(last.accuracyMetres),
    },
  };
}

/**
 * Whether the courier stopped near the drop-off before "delivered": the longest run of
 * consecutive look-back points within `stopRadiusMetres` (plus accuracy) of the drop-off. Under
 * `stopMinSeconds` is a `no-stop` finding. Fewer than two points in the look-back: unknown,
 * nothing is raised (a phone that sent few points is not evidence).
 */
export function noStop(
  settings: IntegritySettings,
  trail: readonly TrailPoint[],
  dropoff: LatLng,
  deliveredAt: Temporal.Instant,
  deliveryId: string,
): Finding | undefined {
  const points = lookback(settings, trail, deliveredAt);
  if (points.length < 2) return undefined;
  let longest = 0;
  let runStart: Temporal.Instant | undefined;
  for (const p of points) {
    const near = metresBetween(p.point, dropoff) <= settings.stopRadiusMetres + p.accuracyMetres;
    if (!near) {
      runStart = undefined;
      continue;
    }
    runStart ??= p.at;
    longest = Math.max(longest, seconds(runStart, p.at));
  }
  // The tap itself ends the stay: a run still open at the last point lasts until "delivered".
  if (runStart !== undefined) longest = Math.max(longest, seconds(runStart, deliveredAt));
  if (longest >= settings.stopMinSeconds) return undefined;
  return {
    kind: 'no-stop',
    subject: deliveryId,
    deliveryId,
    evidence: {
      stoppedSeconds: Math.round(longest),
      neededSeconds: settings.stopMinSeconds,
      points: points.length,
    },
  };
}

// ---- Detectors over counts ---------------------------------------------------------------

/** A device report: mock readings since the last report and the root/jailbreak hint. */
export interface DeviceReport {
  readonly mockReadings: number;
  readonly tampered: boolean;
}

export function mockLocation(
  settings: IntegritySettings,
  report: DeviceReport,
  deviceKey: string,
): Finding | undefined {
  if (report.mockReadings < settings.mockMinReadings) return undefined;
  return {
    kind: 'mock-location',
    subject: deviceKey,
    evidence: { readings: report.mockReadings, minReadings: settings.mockMinReadings },
  };
}

export function deviceTampered(report: DeviceReport, deviceKey: string): Finding | undefined {
  return report.tampered
    ? { kind: 'device-tampered', subject: deviceKey, evidence: { hint: 'root-or-jailbreak' } }
    : undefined;
}

/** Couriers seen on one install in the window: two or more is `shared-device`. */
export function sharedDevice(
  settings: IntegritySettings,
  couriersOnDevice: number,
  deviceKey: string,
): Finding | undefined {
  if (couriersOnDevice < 2) return undefined;
  return {
    kind: 'shared-device',
    subject: deviceKey,
    evidence: { couriers: couriersOnDevice, windowHours: settings.deviceWindowHours },
  };
}

/** Installs one courier used in the window: above the Market's limit is `account-sharing`. */
export function accountSharing(
  settings: IntegritySettings,
  devicesOfCourier: number,
  courierId: string,
): Finding | undefined {
  if (devicesOfCourier <= settings.maxDevicesPerCourier) return undefined;
  return {
    kind: 'account-sharing',
    subject: courierId,
    evidence: {
      devices: devicesOfCourier,
      limit: settings.maxDevicesPerCourier,
      windowHours: settings.deviceWindowHours,
    },
  };
}

/** Jobs the courier declined and then took with a boost, in the window. */
export function boostAbuse(
  settings: IntegritySettings,
  boostedAfterDecline: number,
  courierId: string,
  deliveryId: string,
): Finding | undefined {
  if (boostedAfterDecline < settings.boostMinCount) return undefined;
  return {
    kind: 'boost-abuse',
    subject: courierId,
    deliveryId,
    evidence: {
      count: boostedAfterDecline,
      minCount: settings.boostMinCount,
      windowDays: settings.boostWindowDays,
    },
  };
}

/** Tips between one recipient and one courier in the window (fed once tips exist, package 95). */
export function tipAbuse(
  settings: IntegritySettings,
  tipsFromOneRecipient: number,
  recipientKey: string,
): Finding | undefined {
  if (tipsFromOneRecipient < settings.tipMinCount) return undefined;
  return {
    kind: 'tip-abuse',
    subject: recipientKey,
    evidence: {
      count: tipsFromOneRecipient,
      minCount: settings.tipMinCount,
      windowDays: settings.tipWindowDays,
    },
  };
}

/**
 * Failed deliveries at one address in the window. The evidence says how many couriers they
 * span: many couriers point at the address (a recipient who claims "not home"), one courier at
 * the courier. A person decides.
 */
export function repeatedNotDelivered(
  settings: IntegritySettings,
  failures: number,
  couriers: number,
  addressKey: string,
  deliveryId: string,
): Finding | undefined {
  if (failures < settings.notDeliveredMinCount) return undefined;
  return {
    kind: 'repeated-not-delivered',
    subject: addressKey,
    deliveryId,
    evidence: {
      failures,
      couriers,
      minCount: settings.notDeliveredMinCount,
      windowDays: settings.notDeliveredWindowDays,
    },
  };
}

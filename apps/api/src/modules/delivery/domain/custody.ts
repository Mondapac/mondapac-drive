import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import { DeliveryDomainError } from './errors';
import { codeOf, type ParcelLabel } from './parcel-labels';
import type { ScanMode, ScanStage } from './parcel-scanning';

// The chain of custody of a delivery's parcels (package 93): who scanned which parcel, when,
// where and how, the parcels of another delivery scanned at this stop, and a dispatcher's
// override of a blocked step. Append-only; the handovers themselves are the delivery's history.

export const CUSTODY_STEPS = ['labelled', 'scanned', 'wrong_parcel', 'override'] as const;
export type CustodyStep = (typeof CUSTODY_STEPS)[number];

export const SCAN_METHODS = ['camera', 'manual'] as const;
export type ScanMethod = (typeof SCAN_METHODS)[number];

export const ACTOR_KINDS = ['courier', 'admin', 'merchant', 'system'] as const;
export type CustodyActorKind = (typeof ACTOR_KINDS)[number];

export interface CustodyPoint {
  readonly lat: number;
  readonly lng: number;
}

export interface CustodyEntry {
  readonly id: Id<'CustodyEvent'>;
  readonly deliveryId: Id<'Delivery'>;
  readonly attempt: number;
  readonly step: CustodyStep;
  readonly stage: ScanStage | null;
  readonly code: string | null;
  readonly parcelSeq: number | null;
  readonly method: ScanMethod | null;
  readonly reason: string | null;
  readonly actor: { readonly kind: CustodyActorKind; readonly id: string };
  readonly point: CustodyPoint | null;
  readonly at: Temporal.Instant;
}

/** One read as the courier sends it. */
export interface ScanRead {
  readonly code: string;
  readonly method: ScanMethod;
  readonly reason?: string;
}

export const MAX_SCANS = 50;
export const MAX_REASON = 200;

/** A reason as given: one line, trimmed, 1..200 characters; refused otherwise. */
export function reasonOf(raw: unknown): string {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (reason === '' || [...reason].length > MAX_REASON || /[\p{Cc}\p{Cf}]/u.test(reason)) {
    throw new DeliveryDomainError(
      'parcel.reason-required',
      `Say why in one line of at most ${MAX_REASON} characters`,
    );
  }
  return reason;
}

/**
 * The reads of one scan request, checked: 1..50, each code valid, a typed-in code only when the
 * Market allows it and always with a reason. A code read twice counts once.
 */
export function readsOf(
  reads: readonly ScanRead[],
  allowManualEntry: boolean,
): { code: string; method: ScanMethod; reason: string | null }[] {
  if (reads.length === 0 || reads.length > MAX_SCANS) {
    throw new DeliveryDomainError('parcel.invalid-code', `Send 1 to ${MAX_SCANS} scans`);
  }
  const seen = new Set<string>();
  const out: { code: string; method: ScanMethod; reason: string | null }[] = [];
  for (const read of reads) {
    const code = codeOf(read.code);
    let reason: string | null = null;
    if (read.method === 'manual') {
      if (!allowManualEntry) {
        throw new DeliveryDomainError(
          'parcel.manual-entry-off',
          'Typing in a parcel code is turned off in this Market; scan the label',
        );
      }
      reason = reasonOf(read.reason);
    }
    if (seen.has(code)) continue;
    seen.add(code);
    out.push({ code, method: read.method, reason });
  }
  return out;
}

/** Which parcels a set of codes covers, which are missing and which codes are not this delivery's. */
export interface ScanCheck {
  readonly matched: readonly ParcelLabel[];
  readonly missing: readonly ParcelLabel[];
  readonly extra: readonly string[];
}

export function checkCodes(labels: readonly ParcelLabel[], codes: Iterable<string>): ScanCheck {
  const byCode = new Map(labels.map((label) => [label.code, label]));
  const matched = new Map<number, ParcelLabel>();
  const extra: string[] = [];
  for (const code of codes) {
    const label = byCode.get(code);
    if (label === undefined) {
      if (!extra.includes(code)) extra.push(code);
    } else {
      matched.set(label.seq, label);
    }
  }
  return {
    matched: [...matched.values()].sort((a, b) => a.seq - b.seq),
    missing: labels.filter((label) => !matched.has(label.seq)),
    extra,
  };
}

/** The codes scanned to the delivery at a stage in this attempt. */
export function scannedCodes(
  entries: readonly CustodyEntry[],
  stage: ScanStage,
  attempt: number,
): Set<string> {
  return new Set(
    entries
      .filter((e) => e.step === 'scanned' && e.stage === stage && e.attempt === attempt)
      .flatMap((e) => (e.code === null ? [] : [e.code])),
  );
}

export type ScanGuard =
  | { readonly state: 'ok' }
  | {
      readonly state: 'blocked';
      readonly code: 'parcel.scan-required' | 'parcel.wrong-parcel';
      readonly missing: readonly string[];
    };

/**
 * Whether the step of a stage (pickup or delivered) may be recorded now, from the entries of
 * that stage and attempt (oldest first). Only what came after the latest dispatcher override
 * counts:
 * - the mode is `off`: yes;
 * - a parcel of another delivery (or a code shared with another of the courier's jobs) was
 *   scanned since: no (`parcel.wrong-parcel`) until a dispatcher overrides, however many right
 *   parcels were scanned after it;
 * - the mode is `required` and a parcel has no scan since: no (`parcel.scan-required`), unless
 *   a dispatcher overrode;
 * - otherwise (`optional`): yes.
 */
export function scanGuard(
  stage: ScanStage,
  mode: ScanMode,
  labels: readonly ParcelLabel[],
  entries: readonly CustodyEntry[],
  attempt: number,
): ScanGuard {
  if (mode === 'off') return { state: 'ok' };
  const ofStage = entries.filter((e) => e.stage === stage && e.attempt === attempt);
  const lastOverride = ofStage.map((e) => e.step).lastIndexOf('override');
  const since = ofStage.slice(lastOverride + 1);
  const missing = checkCodes(labels, scannedCodes(ofStage, stage, attempt)).missing.map(
    (label) => label.code,
  );
  if (since.some((e) => e.step === 'wrong_parcel')) {
    return { state: 'blocked', code: 'parcel.wrong-parcel', missing };
  }
  if (lastOverride >= 0) return { state: 'ok' };
  if (mode === 'required' && missing.length > 0) {
    return { state: 'blocked', code: 'parcel.scan-required', missing };
  }
  return { state: 'ok' };
}

/**
 * The most entries one stage of one attempt takes (Hassan M1, package 93): four reads of every
 * parcel and twenty more; past it a scan is refused (`parcel.too-many-scans`).
 */
export function scanCap(maxParcels: number): number {
  return 4 * maxParcels + 20;
}

/** A point kept to about a metre (5 decimals); none when out of range. */
export function custodyPointOf(
  point: { lat: number; lng: number } | undefined,
): CustodyPoint | null {
  if (point === undefined) return null;
  const { lat, lng } = point;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 };
}

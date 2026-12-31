import type { CourierApi, IntegrityDeviceReport } from '../api/client';
import type { Clock } from '../platform/clock/clock';

// Fraud and integrity signals (handoff 99): the app tells the API which install it is (a random
// id it keeps in the keystore, never a hardware id), how many location fixes the OS marked as
// mocked since the last report, and a root or jailbreak hint. The server turns that into
// signals that a person reviews; nothing here blocks the courier.

/** At most one report this often; mocked fixes are counted in between. */
export const REPORT_EVERY_MS = 15 * 60_000;
/** A bound the API also checks (0..10000). */
const MAX_READINGS = 10_000;
const INSTALL_ID_KEY = 'mondapac.integrity.install-id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The part of an expo-location fix this module reads: Android sets `mocked` on a fake fix. */
export interface MaybeMockedFix {
  readonly mocked?: boolean;
}

export interface IntegrityStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

/**
 * Fills bytes from the platform's random source. An identifier, not a secret: the API keys it
 * with a server secret before storing, so a runtime without Web Crypto falls back to Math.random.
 */
function fillRandom(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const crypto = (
    globalThis as { crypto?: { getRandomValues?: (b: Uint8Array<ArrayBuffer>) => unknown } }
  ).crypto;
  if (typeof crypto?.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    return bytes;
  }
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return bytes;
}

/** A version 4 UUID from the platform's random source. */
export function newInstallId(
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = fillRandom,
): string {
  const bytes = random(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The install id kept on this device, made once. */
export async function installId(
  store: IntegrityStore,
  make: () => string = () => newInstallId(),
): Promise<string> {
  const kept = await store.get(INSTALL_ID_KEY);
  if (kept !== null && UUID.test(kept)) return kept;
  const made = make();
  await store.set(INSTALL_ID_KEY, made);
  return made;
}

export interface IntegrityReporterDeps {
  readonly api: () => Pick<CourierApi, 'reportIntegrityDevice'>;
  readonly store: IntegrityStore;
  readonly clock: Clock;
  /** The root or jailbreak hint; false where the platform gives none. */
  readonly tampered: () => Promise<boolean>;
}

/**
 * Counts mocked fixes and reports them with the install id at most every
 * {@link REPORT_EVERY_MS}. A failed report keeps the count for the next one; it never throws.
 */
export class IntegrityReporter {
  private mockReadings = 0;
  private lastReportAt: number | null = null;
  private inFlight = false;

  constructor(private readonly deps: IntegrityReporterDeps) {}

  async noteFixes(fixes: readonly MaybeMockedFix[]): Promise<void> {
    const mocked = fixes.filter((fix) => fix.mocked === true).length;
    this.mockReadings = Math.min(MAX_READINGS, this.mockReadings + mocked);
    const now = this.deps.clock.now();
    if (this.inFlight) return;
    if (this.lastReportAt !== null && now - this.lastReportAt < REPORT_EVERY_MS) return;
    this.inFlight = true;
    const sending = this.mockReadings;
    try {
      const report: IntegrityDeviceReport = {
        installId: await installId(this.deps.store),
        mockReadings: sending,
        tampered: await this.deps.tampered().catch(() => false),
      };
      await this.deps.api().reportIntegrityDevice(report);
      this.mockReadings = Math.max(0, this.mockReadings - sending);
      this.lastReportAt = now;
    } catch {
      // Offline or refused: the count waits for the next batch of fixes.
    } finally {
      this.inFlight = false;
    }
  }
}

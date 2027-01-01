import { ApiError, type CourierApi } from '../api/client';
import type { CourierSession } from '../api/schemas';
import type { SafetyStatus } from '../safety/schemas';
import { toPings, type LocationFix } from './pings';

export const LOCATION_TASK = 'mondapac-courier-location';

export interface TaskBody {
  readonly data?: unknown;
  readonly error?: { readonly message: string } | null;
}

export interface TaskDeps {
  readonly api: () => CourierApi;
  /** The session in memory, or the stored one when the OS started the task without the app. */
  readonly session: () => Promise<CourierSession | null>;
  readonly isOnline: () => Promise<boolean>;
  readonly stopUpdates: () => Promise<void>;
  /** Forgets a session the server no longer accepts. */
  readonly clearSession: () => Promise<void>;
  /** Safety's heartbeat from the background (package 91); absent: none. */
  readonly safety?: SafetyBeatDeps;
}

export interface SafetyBeatDeps {
  /** The accepted delivery (kept with the session), or null. */
  readonly activeDelivery: () => string | null;
  readonly now: () => number;
  /** Schedules the check-in and "Are you OK?" reminders a status asks for. */
  readonly syncReminders: (status: SafetyStatus, now: number) => Promise<void>;
}

/** Until the server says otherwise; the safety settings' default heartbeat. */
const DEFAULT_BEAT_MS = 20_000;
/** With the heartbeat turned off in settings, how often the setting is looked at again. */
const OFF_BEAT_MS = 300_000;

const beat = { last: Number.NEGATIVE_INFINITY, everyMs: DEFAULT_BEAT_MS, emergency: false };

/** Tests: forget the last heartbeat. */
export function resetSafetyBeat(): void {
  beat.last = Number.NEGATIVE_INFINITY;
  beat.everyMs = DEFAULT_BEAT_MS;
  beat.emergency = false;
}

/**
 * The safety heartbeat while the app is in the background (JavaScript timers stop there, the
 * location task does not): on a job or with an open emergency, at most every heartbeat
 * interval, with the newest fix. Its answer schedules the safety reminders, so a check-in that
 * falls due or an "Are you OK?" check reaches the courier with the app closed.
 */
async function safetyBeat(fixes: readonly LocationFix[], deps: TaskDeps): Promise<void> {
  const safety = deps.safety;
  if (!safety) return;
  const deliveryId = safety.activeDelivery();
  if (deliveryId === null && !beat.emergency) return;
  const now = safety.now();
  if (now - beat.last < beat.everyMs) return;
  const fix = [...fixes].reverse().find((one) => one.coords.accuracy !== null);
  if (!fix) return;
  beat.last = now;
  const { latitude, longitude, accuracy } = fix.coords;
  try {
    const status = await deps.api().safetyHeartbeat({
      lat: latitude,
      lng: longitude,
      ...(accuracy === null || accuracy < 0 ? {} : { accuracyMetres: Math.round(accuracy) }),
      deliveryId,
    });
    beat.everyMs = status.heartbeatSeconds > 0 ? status.heartbeatSeconds * 1000 : OFF_BEAT_MS;
    beat.emergency = status.openEmergency !== null;
    await safety.syncReminders(status, now);
  } catch {
    // No signal: the next fix tries again after the interval.
  }
}

/**
 * Handles one batch of background fixes: sends them to tracking only while the courier is
 * online and signed in, and stops the updates otherwise. Coordinates are never logged.
 */
export async function handleLocationUpdate(body: TaskBody, deps: TaskDeps): Promise<void> {
  if (body.error) return;
  const [online, session] = await Promise.all([deps.isOnline(), deps.session()]);
  if (!online || !session) {
    await deps.stopUpdates();
    return;
  }
  const fixes = (body.data as { locations?: LocationFix[] } | undefined)?.locations ?? [];
  await safetyBeat(fixes, deps);
  const pings = toPings(fixes);
  if (pings.length === 0) return;
  try {
    await deps.api().sendPings(pings);
  } catch (error) {
    // A session the server rejects never sends again: stop collecting and forget it. Any other
    // lost batch is replaced by the next one; the latest position is what tracking keeps.
    if (error instanceof ApiError && error.status === 401) {
      await deps.stopUpdates();
      await deps.clearSession();
    }
  }
}

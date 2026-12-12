import type { ActiveJobMemory, SessionSource } from '../api/client';
import { courierSession, type CourierSession } from '../api/schemas';
import { secureStorage } from './secure-storage';

/**
 * The session token lives in the platform keystore (Keychain, Android Keystore) through
 * expo-secure-store, never in AsyncStorage or another plain store.
 */
const SESSION_KEY = 'mondapac.courier.session';
/** Whether the courier is online; the background location task reads it before it sends. */
const ONLINE_KEY = 'mondapac.courier.online';
/** The delivery the courier accepted, until it ends (see ActiveJobMemory). */
const ACTIVE_JOB_KEY = 'mondapac.courier.active-job';

/** The newest dispatch message the courier has seen (an id, no text): drives the unread dot. */
const SEEN_MESSAGE_KEY = 'mondapac.courier.seen-message';

let current: CourierSession | null = null;
let activeJob: string | null = null;

/** The session in memory, which the API adapters attach to each call. */
export const sessionSource: SessionSource = { current: () => current };

export async function loadSession(): Promise<CourierSession | null> {
  const stored = await secureStorage.get(SESSION_KEY);
  if (!stored) {
    current = null;
    // A job left behind by an interrupted sign-out is not the next courier's.
    await activeJobMemory.forget();
    return null;
  }
  const parsed = courierSession.safeParse(safeJson(stored));
  if (!parsed.success) {
    await clearSession();
    return null;
  }
  current = parsed.data;
  activeJob = await secureStorage.get(ACTIVE_JOB_KEY);
  return current;
}

/** The accepted delivery, kept with the session and gone with it. */
export const activeJobMemory: ActiveJobMemory = {
  current: () => activeJob,
  remember: async (deliveryId) => {
    activeJob = deliveryId;
    await secureStorage.set(ACTIVE_JOB_KEY, deliveryId);
  },
  forget: async () => {
    activeJob = null;
    await secureStorage.remove(ACTIVE_JOB_KEY);
  },
};

export async function saveSession(session: CourierSession): Promise<void> {
  // A new session starts without an accepted delivery.
  await activeJobMemory.forget();
  await secureStorage.set(SESSION_KEY, JSON.stringify(session));
  current = session;
}

export async function clearSession(): Promise<void> {
  current = null;
  activeJob = null;
  await Promise.all([
    secureStorage.remove(SESSION_KEY),
    secureStorage.remove(ONLINE_KEY),
    secureStorage.remove(ACTIVE_JOB_KEY),
    secureStorage.remove(SEEN_MESSAGE_KEY),
  ]);
}

export async function setOnlineFlag(online: boolean): Promise<void> {
  if (online) await secureStorage.set(ONLINE_KEY, '1');
  else await secureStorage.remove(ONLINE_KEY);
}

export async function isOnlineFlagSet(): Promise<boolean> {
  return (await secureStorage.get(ONLINE_KEY)) === '1';
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The id of the newest message the courier has opened, kept with the session and gone with it. */
export const seenMessageMemory = {
  get: () => secureStorage.get(SEEN_MESSAGE_KEY),
  set: (messageId: string) => secureStorage.set(SEEN_MESSAGE_KEY, messageId),
};

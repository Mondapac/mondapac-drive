import * as Location from 'expo-location';
import type { Position } from './schemas';

/** How long a fresh fix may take before the last known one is used instead. */
const FIX_TIMEOUT_MS = 2_500;

/**
 * Where the phone is now, from the same expo-location the pings use (the permission is already
 * granted to go online). Null when it cannot be read: safety calls must never wait on GPS.
 */
export async function currentPosition(): Promise<Position | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fresh = await Promise.race([
    Promise.resolve()
      .then(() => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }))
      .catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), FIX_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  const fix =
    fresh ??
    (await Promise.resolve()
      .then(() => Location.getLastKnownPositionAsync())
      .catch(() => null));
  if (!fix) return null;
  const { latitude, longitude, accuracy } = fix.coords;
  return {
    lat: latitude,
    lng: longitude,
    ...(accuracy === null || accuracy < 0 ? {} : { accuracyMetres: Math.round(accuracy) }),
  };
}

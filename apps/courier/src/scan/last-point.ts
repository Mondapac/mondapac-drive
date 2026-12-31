import * as Location from 'expo-location';
import type { ScanInput } from './schemas';

/**
 * The phone's last known position, only when the courier has already allowed location: a scan
 * never asks for a permission and never waits for a new fix.
 */
export async function lastKnownPoint(): Promise<ScanInput['point']> {
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) return undefined;
    const position = await Location.getLastKnownPositionAsync();
    if (!position) return undefined;
    return { lat: position.coords.latitude, lng: position.coords.longitude };
  } catch {
    return undefined;
  }
}

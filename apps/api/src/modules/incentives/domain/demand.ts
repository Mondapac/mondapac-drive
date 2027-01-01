import type { LngLat } from './geometry';

export type DemandLevel = 'busy' | 'steady' | 'quiet';

/** An area's level from its recent bookings (no forecast). */
export function levelFromRecent(
  bookings: number,
  rules: { readonly busyAt: number; readonly quietBelow: number },
): DemandLevel {
  if (bookings >= rules.busyAt) return 'busy';
  if (bookings < rules.quietBelow) return 'quiet';
  return 'steady';
}

/** An area's level from the forecast's current slot: short of couriers is busy. */
export function levelFromForecast(
  slot: { readonly expected: number; readonly gap: number } | undefined,
  busyGap: number,
): DemandLevel {
  if (slot === undefined || slot.expected <= 0) return 'quiet';
  return slot.gap >= busyGap ? 'busy' : 'steady';
}

/** The centre of a boundary (mean of its corners), or null. */
export function centreOf(boundary: readonly LngLat[] | null | undefined): LngLat | null {
  if (boundary === null || boundary === undefined || boundary.length === 0) return null;
  const points =
    boundary.length > 1 &&
    boundary[0]![0] === boundary[boundary.length - 1]![0] &&
    boundary[0]![1] === boundary[boundary.length - 1]![1]
      ? boundary.slice(0, -1)
      : boundary;
  const lng = points.reduce((sum, point) => sum + point[0], 0) / points.length;
  const lat = points.reduce((sum, point) => sum + point[1], 0) / points.length;
  return [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6];
}

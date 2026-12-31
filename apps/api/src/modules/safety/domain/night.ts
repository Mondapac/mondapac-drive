import type { Temporal } from '@mondapac-drive/shared-kernel';

/**
 * Whether `at` falls in the night window of the Market's zone: from `start` (inclusive) to `end`
 * (exclusive), both `HH:MM`; a window whose start is after its end crosses midnight. Equal
 * start and end: never night.
 */
export function isNight(
  at: Temporal.Instant,
  timeZone: string,
  start: string,
  end: string,
): boolean {
  const local = at.toZonedDateTimeISO(timeZone);
  const clock = `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
  if (start === end) return false;
  return start < end ? start <= clock && clock < end : clock >= start || clock < end;
}

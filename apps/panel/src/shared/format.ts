import { dateFormat } from './intl.ts';

// Every instant the panel shows is in the Market's time zone (PANEL_TIME_ZONE, next-intl's
// `timeZone`), so a row shows no zone; the shell names the zone once (zoneName).

function parse(iso: string | null): Date | null {
  if (iso === null) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** An instant from the API in the Market's zone ("12 Dec 2026, 3:30 pm"); a bad value is a dash. */
export function formatInstant(iso: string | null, locale: string, timeZone: string): string {
  const date = parse(iso);
  if (date === null) return '-';
  return dateFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(date);
}

/** The calendar year of an instant in a zone. */
function yearIn(date: Date, locale: string, timeZone: string): string {
  return dateFormat(locale, { year: 'numeric', timeZone }).format(date);
}

/**
 * A compact instant for a table cell ("14 Oct, 3:30 am") in the Market's zone; the year only when
 * it is not the year of `now` there.
 */
export function shortInstant(
  iso: string | null,
  locale: string,
  timeZone: string,
  now: Date = new Date(),
): string {
  const date = parse(iso);
  if (date === null) return '-';
  const sameYear = yearIn(date, locale, timeZone) === yearIn(now, locale, timeZone);
  return dateFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(date);
}

/**
 * The zone's short name at an instant ("AEST", "NZDT"), for the one place that names it. A zone
 * with no abbreviation in this locale shows its offset ("GMT+10"), which Intl gives instead.
 */
export function zoneName(locale: string, timeZone: string, at: Date = new Date()): string {
  const part = dateFormat(locale, { timeZoneName: 'short', timeZone })
    .formatToParts(at)
    .find((entry) => entry.type === 'timeZoneName');
  return part?.value ?? timeZone;
}

/**
 * An instant in the holder's own IANA zone, labelled with the zone's short name ("9 Oct 2026,
 * 11:30 pm AEST"). A zone this runtime does not know falls back to the Market's zone.
 */
export function formatInstantInZone(
  iso: string | null,
  locale: string,
  zone: string,
  marketZone: string,
): string {
  const date = parse(iso);
  if (date === null) return '-';
  try {
    return dateFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
      timeZone: zone,
    }).format(date);
  } catch {
    return formatInstant(iso, locale, marketZone);
  }
}

/**
 * Tomorrow at 00:00 in a time zone, as the `YYYY-MM-DDTHH:MM` local time the settings API takes
 * (it reads it in the Market's zone, so no offset is sent).
 */
export function tomorrowIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  // Calendar arithmetic only: UTC here is a plain calendar, not a zone.
  const next = new Date(Date.UTC(part('year'), part('month') - 1, part('day') + 1));
  return `${next.toISOString().slice(0, 10)}T00:00`;
}

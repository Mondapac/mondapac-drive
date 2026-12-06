// Commission rates travel as whole basis points (1 % = 100 bps). The panel shows and takes them
// as a percentage with at most two decimals, converted as text so no float rounding reaches the
// API.

/** The most a rate may be: 100 %. */
export const MAX_RATE_BPS = 10_000;

/** 250 -> "2.5", 1000 -> "10", 5 -> "0.05". A bad value shows as a dash. */
export function percentText(bps: number): string {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_RATE_BPS) return '-';
  const whole = Math.trunc(bps / 100);
  const fraction = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/u, '');
  return fraction === '' ? String(whole) : `${whole}.${fraction}`;
}

/**
 * What an admin typed as a percentage ("2.5", "2,5", "10", "0.05") as basis points, or null when
 * it is not a number from 0 to 100 with at most two decimals.
 */
export function bpsFromPercent(typed: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/u.exec(typed.trim().replace(/\s*%$/u, ''));
  if (match === null) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= MAX_RATE_BPS ? bps : null;
}

/** A calendar day "YYYY-MM-DD" that exists. */
export function isCalendarDay(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

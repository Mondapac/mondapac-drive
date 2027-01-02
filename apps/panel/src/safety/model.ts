// Pure rules of the safety screens.
import type { AdminAlert, AlertStatus, Point } from './types.ts';

export const TABS = ['alerts', 'reports', 'zones'] as const;
export const ALERT_FILTERS = ['active', 'shadow', 'closed'] as const;
export const REPORT_FILTERS = ['new', 'reviewed', 'dismissed', 'all'] as const;
export const ZONE_FILTERS = ['active', 'ended'] as const;

/** The value of a query parameter when it is one of the choices, else the first choice. */
export function choiceOf<T extends string>(value: unknown, choices: readonly [T, ...T[]]): T;
export function choiceOf<T extends string>(value: unknown, choices: readonly T[]): T;
export function choiceOf<T extends string>(value: unknown, choices: readonly T[]): T {
  return choices.find((choice) => choice === value) ?? (choices[0] as T);
}

/** An alert somebody may still have to act on; the page keeps reading while there is one. */
export const isActive = (status: AlertStatus): boolean =>
  status === 'checking' || status === 'open' || status === 'acknowledged';

/** Emergencies first; within each group the API's order (newest first) stays. */
export function emergencyFirst<T extends Pick<AdminAlert, 'kind'>>(alerts: readonly T[]): T[] {
  return [...alerts].sort(
    (a, b) => Number(b.kind === 'emergency') - Number(a.kind === 'emergency'),
  );
}

const DECIMAL = /^-?\d{1,3}(\.\d+)?$/u;

function degrees(text: string, limit: number): number | null {
  if (!DECIMAL.test(text.trim())) return null;
  const value = Number(text.trim());
  return Math.abs(value) <= limit ? value : null;
}

export const latitudeOf = (text: string): number | null => degrees(text, 90);
export const longitudeOf = (text: string): number | null => degrees(text, 180);

/** A radius in whole metres above zero; the API holds the upper limit. */
export function radiusOf(text: string): number | null {
  return /^[1-9]\d{0,6}$/u.test(text.trim()) ? Number(text.trim()) : null;
}

/** "-27.4698, 153.0251": five decimals, about a metre. */
export const pointText = (point: Point): string =>
  `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;

/** A phone number as a `tel:` link: digits and a leading plus only. */
export const telHref = (phone: string): string =>
  `tel:${phone.trim().startsWith('+') ? '+' : ''}${phone.replace(/\D/gu, '')}`;

/** The instant as `YYYY-MM-DDTHH:MM` in a time zone, comparable with a datetime-local value. */
export function localMinute(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

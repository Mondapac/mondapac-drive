// What a settings field shows and how its text becomes the API's value. Money is integer minor
// units of the Market's currency, converted as text (never through a float); distances are
// metres shown as km; basis points are shown as percent.

export type Unit =
  | 'money'
  | 'bps'
  | 'percent'
  | 'seconds'
  | 'minutes'
  | 'days'
  | 'count'
  | 'km'
  | 'metres'
  | 'kmh'
  | 'factor'
  | 'text'
  | 'toggle'
  | 'choice'
  /** A list of host names, one per line. */
  | 'hosts'
  /** Payment gateway codes, the first being the default (package 105). */
  | 'gateways'
  /** Kinds of payment method (package 105). */
  | 'methods'
  /** Whole days from 1 to 30, each a retry (package 105). */
  | 'day-list'
  /** US micro-dollars (the AI caps), shown as dollars. */
  | 'usd';

/** Digits after the decimal point of a currency (2 for AUD, 0 for JPY). */
export function exponentOf(currency: string): number {
  return new Intl.NumberFormat('und', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits as number;
}

/** A whole number of minor (or other) units as decimal text with `places` places: 1050, 2 → "10.50". */
export function scaledText(value: number, places: number): string {
  if (places === 0) return String(value);
  const negative = value < 0;
  const digits = String(Math.abs(value)).padStart(places + 1, '0');
  const text = `${digits.slice(0, -places)}.${digits.slice(-places)}`;
  return negative ? `-${text}` : text;
}

/** Decimal text with at most `places` places as a whole number of units: "10.5", 2 → 1050. */
export function scaledValue(text: string, places: number): number | null {
  const match = /^(\d{1,9})(?:\.(\d*))?$/u.exec(text.trim());
  if (match === null) return null;
  const fraction = match[2] ?? '';
  if (fraction.length > places) return null;
  return Number(`${match[1] as string}${fraction.padEnd(places, '0')}`);
}

/** The decimal places a unit's text takes. */
function placesOf(unit: Unit, currency: string): number {
  if (unit === 'money') return exponentOf(currency);
  if (unit === 'bps') return 2;
  if (unit === 'km') return 3;
  if (unit === 'percent') return 2;
  if (unit === 'kmh' || unit === 'factor') return 2;
  if (unit === 'usd') return 6;
  return 0;
}

/** The text a field shows for an API value. */
export function displayOf(unit: Unit, value: unknown, currency: string): string | boolean {
  if (unit === 'hosts') return Array.isArray(value) ? value.join('\n') : '';
  if (unit === 'toggle') return value === true;
  if (unit === 'gateways' || unit === 'methods' || unit === 'day-list') {
    return Array.isArray(value) ? value.join(', ') : '';
  }
  if (unit === 'text' || unit === 'choice') return typeof value === 'string' ? value : '';
  if (typeof value !== 'number') return '';
  if (unit === 'percent' || unit === 'kmh' || unit === 'factor') return String(value);
  // Dollars with the cents always, and more places only when the value has them.
  if (unit === 'usd') return scaledText(value, 6).replace(/(\.\d\d\d*?)0+$/u, '$1');
  return scaledText(value, placesOf(unit, currency));
}

const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;

/** Host names split on lines, commas or spaces, lower case, each once; null when one is not. */
function hostsOf(text: string): readonly string[] | null {
  const hosts = [
    ...new Set(
      text
        .toLowerCase()
        .split(/[\s,]+/u)
        .filter((host) => host !== ''),
    ),
  ];
  const fine = hosts.length <= 50 && hosts.every((host) => host.length <= 253 && HOST.test(host));
  return fine ? hosts : null;
}

/** What a list unit's words may be, how many, and whether the list may be empty. */
const CODE_LISTS = {
  gateways: { allowed: ['stripe', 'square', 'fake'], min: 0 },
  methods: { allowed: ['card', 'becs'], min: 1 },
} as const;

const wordsOf = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .split(/[\s,]+/u)
    .filter((word) => word !== '');

/** Known codes in the order typed, none twice; null otherwise. */
function codesOf(text: string, unit: keyof typeof CODE_LISTS): readonly string[] | null {
  const { allowed, min } = CODE_LISTS[unit];
  const words = wordsOf(text);
  const fine =
    words.length >= min &&
    new Set(words).size === words.length &&
    words.every((word) => (allowed as readonly string[]).includes(word));
  return fine ? words : null;
}

/** At most six whole days from 1 to 30, in the order typed; empty is one try only. */
function dayListOf(text: string): readonly number[] | null {
  const words = wordsOf(text);
  const fine =
    words.length <= 6 &&
    words.every((word) => /^\d{1,2}$/u.test(word) && Number(word) >= 1 && Number(word) <= 30);
  return fine ? words.map(Number) : null;
}

/** The API value of a field's text, or null when the text is not a value of the unit. */
export function valueOf(unit: Unit, shown: string | boolean, currency: string): unknown {
  if (unit === 'toggle') return shown === true;
  if (typeof shown !== 'string') return null;
  if (unit === 'hosts') return hostsOf(shown);
  if (unit === 'gateways' || unit === 'methods') return codesOf(shown, unit);
  if (unit === 'day-list') return dayListOf(shown);
  if (unit === 'text' || unit === 'choice') return shown;
  if (unit === 'percent' || unit === 'kmh' || unit === 'factor') {
    const parsed = scaledValue(shown, 2);
    return parsed === null ? null : parsed / 100;
  }
  return scaledValue(shown, placesOf(unit, currency));
}

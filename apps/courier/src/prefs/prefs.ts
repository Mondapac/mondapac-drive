/**
 * The courier's own app preferences, kept on this phone only (never sent to the server): the
 * look, the map app for directions, offer alerts, keeping the screen on during a job and a daily
 * earnings goal. Framework-free, so the rules are tested without React.
 */
export const THEME_CHOICES = ['system', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

/** Which app opens for turn-by-turn directions; `default` is the phone's own map app. */
export const NAV_APPS = ['default', 'google', 'waze'] as const;
export type NavApp = (typeof NAV_APPS)[number];

export interface Prefs {
  readonly theme: ThemeChoice;
  readonly navApp: NavApp;
  /** Vibrate when an offer arrives and on each confirmed step. */
  readonly vibration: boolean;
  /** Keep the screen on while a delivery is open. */
  readonly keepAwake: boolean;
  /** The daily earnings goal (minor units and currency); null when none is set. */
  readonly dailyGoal: { readonly amount: string; readonly currency: string } | null;
}

export const DEFAULT_PREFS: Prefs = {
  theme: 'system',
  navApp: 'default',
  vibration: true,
  keepAwake: true,
  dailyGoal: null,
};

/** The largest goal the app accepts, in minor units (a typo guard, not a business rule). */
export const MAX_GOAL_MINOR = 10_000_000;

const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T =>
  typeof value === 'string' && (values as readonly string[]).includes(value)
    ? (value as T)
    : fallback;

/** Stored preferences read back; anything unknown or damaged falls back to the default. */
export function parsePrefs(raw: string | null): Prefs {
  if (!raw) return DEFAULT_PREFS;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_PREFS;
  }
  if (typeof value !== 'object' || value === null) return DEFAULT_PREFS;
  const v = value as Record<string, unknown>;
  const goal = v.dailyGoal as { amount?: unknown; currency?: unknown } | null | undefined;
  return {
    theme: oneOf(THEME_CHOICES, v.theme, DEFAULT_PREFS.theme),
    navApp: oneOf(NAV_APPS, v.navApp, DEFAULT_PREFS.navApp),
    vibration: typeof v.vibration === 'boolean' ? v.vibration : DEFAULT_PREFS.vibration,
    keepAwake: typeof v.keepAwake === 'boolean' ? v.keepAwake : DEFAULT_PREFS.keepAwake,
    dailyGoal:
      goal &&
      typeof goal.amount === 'string' &&
      /^[1-9][0-9]{0,15}$/.test(goal.amount) &&
      Number(goal.amount) <= MAX_GOAL_MINOR &&
      typeof goal.currency === 'string' &&
      /^[A-Z]{3}$/.test(goal.currency)
        ? { amount: goal.amount, currency: goal.currency }
        : null,
  };
}

/**
 * A goal the courier typed in major units ("150" or "150.50") as minor units of a currency with
 * `fractionDigits` decimals. Empty clears the goal (null); anything else unreadable is undefined.
 */
export function parseGoal(input: string, fractionDigits: number): number | null | undefined {
  const trimmed = input.trim().replace(',', '.');
  if (trimmed === '') return null;
  const pattern = fractionDigits > 0 ? new RegExp(`^\\d+(\\.\\d{1,${fractionDigits}})?$`) : /^\d+$/;
  if (!pattern.test(trimmed)) return undefined;
  const [whole = '0', fraction = ''] = trimmed.split('.');
  const minor =
    Number(whole) * 10 ** fractionDigits + Number(fraction.padEnd(fractionDigits, '0') || '0');
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > MAX_GOAL_MINOR) return undefined;
  return minor;
}

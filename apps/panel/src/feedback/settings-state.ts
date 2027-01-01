// The lists and hours of Settings > Tracking page (package 95), as the form holds them; the
// switches and numbers are ordinary fields (settings/pages.ts). The API validates everything.

import type { SettingLeaf } from '../settings/types.ts';
import { scaledText, scaledValue, exponentOf } from '../settings/units.ts';

export const TRACKING_PATHS = {
  dayStart: 'trackingPage.reschedule.dayStart',
  dayEnd: 'trackingPage.reschedule.dayEnd',
  deliveryTags: 'trackingPage.ratings.tags.delivery',
  pickupTags: 'trackingPage.ratings.tags.pickup',
  dropoffTags: 'trackingPage.ratings.tags.dropoff',
  problemTypes: 'trackingPage.problems.types',
  presets: 'trackingPage.tips.presetsMinor',
  languages: 'trackingPage.languages',
} as const;

export const TAG_PATHS = [
  TRACKING_PATHS.deliveryTags,
  TRACKING_PATHS.pickupTags,
  TRACKING_PATHS.dropoffTags,
] as const;

/** The codes the API accepts (tracking-page-config.ts). */
export const PROBLEM_TYPES = [
  'not-received',
  'damaged',
  'wrong-item',
  'missing-item',
  'late',
  'courier-conduct',
  'other',
];
export const LANGUAGES = ['en', 'fa', 'ar', 'ur', 'tr'];
export const MAX_TAGS = 20;
export const MAX_PRESETS = 5;

export interface TagRow {
  readonly code: string;
  readonly label: string;
}

export interface TrackingState {
  readonly dayStart: string;
  readonly dayEnd: string;
  readonly tags: Readonly<Record<string, readonly TagRow[]>>;
  readonly problemTypes: readonly string[];
  /** Amounts as typed, in the currency's major unit. */
  readonly presets: readonly string[];
  /** In order: the first is the fallback. */
  readonly languages: readonly string[];
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function trackingFrom(read: (path: string) => unknown, currency: string): TrackingState {
  const presets = read(TRACKING_PATHS.presets);
  return {
    dayStart: text(read(TRACKING_PATHS.dayStart)),
    dayEnd: text(read(TRACKING_PATHS.dayEnd)),
    tags: Object.fromEntries(
      TAG_PATHS.map((path) => {
        const value = read(path);
        const rows = Array.isArray(value) ? (value as Partial<TagRow>[]) : [];
        return [path, rows.map((row) => ({ code: text(row.code), label: text(row.label) }))];
      }),
    ),
    problemTypes: strings(read(TRACKING_PATHS.problemTypes)),
    presets: Array.isArray(presets)
      ? presets.map((amount) => scaledText(Number(amount), exponentOf(currency)))
      : [],
    languages: strings(read(TRACKING_PATHS.languages)),
  };
}

const CODE = /^[a-z][a-z0-9-]{1,39}$/u;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/u;

/** The API value of one leaf, or undefined when what is typed is not a value of it. */
export function trackingValue(state: TrackingState, path: string, currency: string): unknown {
  switch (path) {
    case TRACKING_PATHS.dayStart:
      return TIME.test(state.dayStart) ? state.dayStart : undefined;
    case TRACKING_PATHS.dayEnd:
      return TIME.test(state.dayEnd) && state.dayStart < state.dayEnd ? state.dayEnd : undefined;
    case TRACKING_PATHS.problemTypes:
      return state.problemTypes.length === 0 ? undefined : state.problemTypes;
    case TRACKING_PATHS.languages:
      return state.languages.length === 0 ? undefined : state.languages;
    case TRACKING_PATHS.presets: {
      const amounts = state.presets.map((amount) => scaledValue(amount, exponentOf(currency)));
      return amounts.length === 0 || amounts.some((amount) => amount === null || amount < 1)
        ? undefined
        : amounts;
    }
    default: {
      const rows = (state.tags[path] ?? []).map((row) => ({
        code: row.code.trim(),
        label: row.label.trim(),
      }));
      const codes = new Set(rows.map((row) => row.code));
      return codes.size === rows.length &&
        rows.every((row) => CODE.test(row.code) && row.label !== '' && row.label.length <= 40)
        ? rows
        : undefined;
    }
  }
}

/** The leaves of the page that this editor shows. */
export function trackingLeaves(leaves: readonly SettingLeaf[]): readonly SettingLeaf[] {
  const paths: readonly string[] = Object.values(TRACKING_PATHS);
  return leaves.filter((leaf) => paths.includes(leaf.path));
}

/** The message key of a path's label and error. */
export const TRACKING_IDS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(TRACKING_PATHS).map(([id, path]) => [path, id]),
);

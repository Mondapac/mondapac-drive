// What the API's feedback view of a link answers (GET /feedback/links/:token, package 95), read
// field by field so nothing else the API might add reaches the page. Pure.

export type DropPreference = 'leave_at_door' | 'hand_to_me';

export interface FeedbackView {
  readonly language: string;
  readonly languages: readonly string[];
  readonly actions: {
    readonly instructions: boolean;
    readonly dropPreference: boolean;
    readonly reschedule: boolean;
    readonly redelivery: boolean;
    readonly proofPhoto: boolean;
    readonly reportProblem: boolean;
    readonly rate: boolean;
    readonly tip: boolean;
  };
  readonly preferences: {
    readonly dropPreference: DropPreference | null;
    readonly instructions: string | null;
    readonly safePlace: string | null;
    readonly maxLength: number;
    readonly changesLeft: number;
  };
  readonly windows: readonly { readonly start: string; readonly end: string }[];
  readonly requests: readonly {
    readonly kind: 'reschedule' | 'redelivery';
    readonly status: 'sent' | 'done' | 'declined';
    readonly windowStart: string;
    readonly windowEnd: string;
  }[];
  readonly requestsLeft: number;
  readonly rating: { readonly score: number; readonly tags: readonly string[] } | null;
  readonly ratingTags: readonly { readonly code: string; readonly label: string }[];
  readonly commentMaxLength: number;
  readonly problemTypes: readonly string[];
  readonly problemsLeft: number;
  readonly problemCommentMaxLength: number;
  readonly tip: {
    readonly presets: readonly number[];
    readonly max: number;
    readonly currency: string;
    readonly given: { readonly amount: number; readonly status: string } | null;
  } | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const bool = (value: unknown) => value === true;
const count = (value: unknown, max = 1_000_000) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max ? value : 0;
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && [...value].length <= max ? value : null;
const code = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(value);
const instant = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
const list = (value: unknown, max: number): readonly unknown[] =>
  Array.isArray(value) ? value.slice(0, max) : [];

export function readFeedback(raw: unknown): FeedbackView | undefined {
  if (!isRecord(raw) || !isRecord(raw['actions']) || !isRecord(raw['preferences'])) {
    return undefined;
  }
  const language = raw['language'];
  if (typeof language !== 'string' || !/^[a-z]{2,3}$/.test(language)) return undefined;
  const actions = raw['actions'];
  const prefs = raw['preferences'];
  const choice = prefs['dropPreference'];
  const tip = raw['tip'];
  const rating = raw['rating'];
  return {
    language,
    languages: list(raw['languages'], 20).filter(
      (lang): lang is string => typeof lang === 'string' && /^[a-z]{2,3}$/.test(lang),
    ),
    actions: {
      instructions: bool(actions['instructions']),
      dropPreference: bool(actions['dropPreference']),
      reschedule: bool(actions['reschedule']),
      redelivery: bool(actions['redelivery']),
      proofPhoto: bool(actions['proofPhoto']),
      reportProblem: bool(actions['reportProblem']),
      rate: bool(actions['rate']),
      tip: bool(actions['tip']),
    },
    preferences: {
      dropPreference: choice === 'leave_at_door' || choice === 'hand_to_me' ? choice : null,
      instructions: text(prefs['instructions'], 2000),
      safePlace: text(prefs['safePlace'], 2000),
      maxLength: count(prefs['maxLength'], 2000),
      changesLeft: count(prefs['changesLeft'], 1000),
    },
    windows: list(raw['windows'], 200).flatMap((window) =>
      isRecord(window) && instant(window['start']) && instant(window['end'])
        ? [{ start: window['start'], end: window['end'] }]
        : [],
    ),
    requests: list(raw['requests'], 20).flatMap((request) => {
      if (!isRecord(request)) return [];
      const { kind, status, windowStart, windowEnd } = request;
      return (kind === 'reschedule' || kind === 'redelivery') &&
        (status === 'sent' || status === 'done' || status === 'declined') &&
        instant(windowStart) &&
        instant(windowEnd)
        ? [{ kind, status, windowStart, windowEnd }]
        : [];
    }),
    requestsLeft: count(raw['requestsLeft'], 100),
    rating:
      isRecord(rating) && typeof rating['score'] === 'number'
        ? {
            score: Math.min(5, Math.max(1, Math.round(rating['score']))),
            tags: list(rating['tags'], 20).filter(code),
          }
        : null,
    ratingTags: list(raw['ratingTags'], 30).flatMap((tag) =>
      isRecord(tag) && code(tag['code']) && text(tag['label'], 60) !== null
        ? [{ code: tag['code'], label: tag['label'] as string }]
        : [],
    ),
    commentMaxLength: count(raw['commentMaxLength'], 2000),
    problemTypes: list(raw['problemTypes'], 20).filter(code),
    problemsLeft: count(raw['problemsLeft'], 100),
    problemCommentMaxLength: count(raw['problemCommentMaxLength'], 2000),
    tip:
      isRecord(tip) && typeof tip['currency'] === 'string' && /^[A-Z]{3}$/.test(tip['currency'])
        ? {
            presets: list(tip['presets'], 6).filter(
              (amount): amount is number => count(amount, 10_000_000) > 0,
            ),
            max: count(tip['max'], 10_000_000),
            currency: tip['currency'],
            given: isRecord(tip['given'])
              ? {
                  amount: count(tip['given']['amount'], 10_000_000),
                  status: typeof tip['given']['status'] === 'string' ? tip['given']['status'] : '',
                }
              : null,
          }
        : null,
  };
}

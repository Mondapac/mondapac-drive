// The /feedback page's URL: the tab and its filters, so a view can be bookmarked and shared.

export const TABS = ['review', 'ratings', 'problems', 'requests', 'tips', 'summary'] as const;
export type FeedbackTab = (typeof TABS)[number];

export const TAKE = 25;
export const SUMMARY_PERIODS = ['7', '30', '90'] as const;

const FILTERS = {
  target: ['delivery', 'pickup', 'dropoff'],
  review: ['none', 'open', 'closed'],
  maxScore: ['1', '2', '3', '4'],
  days: ['7', '30', '90', '365'],
} as const;
const STATUSES = {
  problems: ['open', 'closed', 'all'],
  requests: ['sent', 'done', 'declined', 'all'],
} as const;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface FeedbackQuery {
  readonly tab: FeedbackTab;
  readonly skip: number;
  readonly target: string;
  readonly review: string;
  readonly maxScore: string;
  readonly days: string;
  readonly courier: string;
  /** Problems and requests: which status to list; `all` for every one. */
  readonly status: string;
}

type Raw = Record<string, string | string[] | undefined>;

const pick = (raw: Raw, key: string, allowed: readonly string[], fallback: string): string => {
  const value = raw[key];
  return typeof value === 'string' && allowed.includes(value) ? value : fallback;
};

/** The page's URL parameters, checked: another shape falls back to the default. */
export function parseFeedbackQuery(raw: Raw): FeedbackQuery {
  const tab = TABS.find((entry) => entry === raw['tab']) ?? 'review';
  const skip = typeof raw['skip'] === 'string' ? Number(raw['skip']) : 0;
  const courier = raw['courier'];
  return {
    tab,
    skip: Number.isInteger(skip) && skip > 0 && skip <= 100_000 ? skip : 0,
    target: pick(raw, 'target', FILTERS.target, ''),
    review: pick(raw, 'review', FILTERS.review, ''),
    maxScore: pick(raw, 'maxScore', FILTERS.maxScore, ''),
    days:
      tab === 'summary'
        ? pick(raw, 'days', SUMMARY_PERIODS, '30')
        : pick(raw, 'days', FILTERS.days, ''),
    courier: typeof courier === 'string' && ID.test(courier) ? courier : '',
    status:
      tab === 'problems'
        ? pick(raw, 'status', STATUSES.problems, 'open')
        : tab === 'requests'
          ? pick(raw, 'status', STATUSES.requests, 'sent')
          : '',
  };
}

/** The panel's URL of a tab, with its filters and page. */
export function feedbackHref(
  query: Partial<FeedbackQuery> & { readonly tab: FeedbackTab },
): string {
  const params = new URLSearchParams();
  if (query.tab !== 'review') params.set('tab', query.tab);
  for (const key of ['target', 'review', 'maxScore', 'days', 'courier', 'status'] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  if (query.skip) params.set('skip', String(query.skip));
  const text = params.toString();
  return text === '' ? '/feedback' : `/feedback?${text}`;
}

/** The API read of a tab. */
export function feedbackApiPath(query: FeedbackQuery): string {
  if (query.tab === 'summary') return `feedback/admin/summary?days=${query.days}`;
  const params = new URLSearchParams();
  if (query.tab === 'review') params.set('review', 'open');
  if (query.tab === 'ratings') {
    for (const key of ['review', 'target', 'courier', 'maxScore', 'days'] as const) {
      if (query[key] !== '') params.set(key, query[key]);
    }
  }
  if (query.status !== '' && query.status !== 'all') params.set('status', query.status);
  if (query.skip > 0) params.set('skip', String(query.skip));
  params.set('take', String(TAKE));
  const list = query.tab === 'review' ? 'ratings' : query.tab;
  return `feedback/admin/${list}?${params.toString()}`;
}

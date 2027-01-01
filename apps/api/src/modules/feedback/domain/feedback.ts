import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { FeedbackDomainError } from './errors';
import type { FeedbackSettings, RatingTag, RecipientProblemType } from './settings';

export type { RatingTag } from './settings';

// The rules of feedback (handoff 95): what the recipient may say on the tracking page and when,
// the ratings both ways, requests for a new window, problem reports and tips. Pure: the times,
// the delivery's facts and the Market's settings come in. A low score only opens a review for a
// person; nothing here restricts a courier (Fair Work, handoff 89 rule 5).

// ---------------------------------------------------------------------------------------------
// The delivery as feedback sees it

/** Delivery statuses before the courier has the parcel. */
const BEFORE_PICKUP: ReadonlySet<string> = new Set([
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
]);
const NOT_DELIVERED: ReadonlySet<string> = new Set(['DELIVERY_FAILED', 'RETURNING', 'RETURNED']);

/** What feedback knows of a delivery: no name, address or phone of the recipient. */
export interface DeliveryFacts {
  readonly deliveryId: string;
  /** The delivery module's status (`DELIVERED`, `AT_PICKUP`, ...). */
  readonly status: string;
  readonly merchantId: string;
  readonly courierId: string | null;
  /** The courier assigned now; null after an unassignment (Hassan M1, 95). */
  readonly currentCourierId: string | null;
  readonly sellerName: string;
  readonly pickedUpAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** Delivered, failed or cancelled; null while it runs. */
  readonly endedAt: Temporal.Instant | null;
  readonly currency: string;
  readonly recipientLanguage: string | null;
}

export type Phase = 'running' | 'delivered' | 'not_delivered' | 'cancelled';

export function phaseOf(status: string): Phase {
  if (status === 'DELIVERED') return 'delivered';
  if (status === 'CANCELLED') return 'cancelled';
  if (NOT_DELIVERED.has(status)) return 'not_delivered';
  return 'running';
}

export const isBeforePickup = (status: string): boolean => BEFORE_PICKUP.has(status);

/** The seller as the scorecard keys it (delivery's `sellerKeyOf`). */
export const sellerKeyOf = (sellerName: string): string => sellerName.trim().toLowerCase();

const fail = (code: string, message: string): never => {
  throw new FeedbackDomainError(code, message);
};

/**
 * Free text as stored: trimmed, control characters and runs of spaces folded to one space;
 * empty is null. Longer than `max` code points is refused.
 */
export function cleanText(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  // Control and format characters (zero-width, bidi overrides) and line breaks: one space.
  const text = value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ');
  const folded = text.replace(/\s+/gu, ' ').trim();
  if (folded === '') return null;
  if ([...folded].length > max) fail('feedback.text-too-long', `At most ${max} characters`);
  return folded;
}

// ---------------------------------------------------------------------------------------------
// The recipient's wishes

export const DROP_PREFERENCES = ['leave_at_door', 'hand_to_me'] as const;
export type DropPreference = (typeof DROP_PREFERENCES)[number];

export interface Preference {
  readonly deliveryId: string;
  readonly dropPreference: DropPreference | null;
  readonly instructions: string | null;
  readonly safePlace: string | null;
  readonly changes: number;
  readonly updatedAt: Temporal.Instant;
  readonly version: number;
}

/** What the recipient sends: a field left out stays as it is; null clears it. */
export interface PreferenceChange {
  readonly dropPreference?: DropPreference | null;
  readonly instructions?: string | null;
  readonly safePlace?: string | null;
}

/** The recipient changes the instructions, safe place or drop-off choice while it runs. */
export function changePreference(
  current: Preference | undefined,
  change: PreferenceChange,
  facts: DeliveryFacts,
  settings: FeedbackSettings,
  now: Temporal.Instant,
): Preference {
  if (phaseOf(facts.status) !== 'running' || facts.status === 'AT_DROPOFF') {
    fail('feedback.too-late', 'The delivery is at the door or has ended');
  }
  const { actions, preferences } = settings;
  if (
    (!actions.instructions &&
      (change.instructions !== undefined || change.safePlace !== undefined)) ||
    (!actions.dropPreference && change.dropPreference !== undefined)
  ) {
    fail('feedback.action-off', 'This is turned off for the Market');
  }
  const changes = (current?.changes ?? 0) + 1;
  if (changes > preferences.maxChanges) {
    fail('feedback.too-many-changes', 'The instructions were changed too often');
  }
  const text = (value: string | null | undefined, before: string | null) =>
    value === undefined ? before : cleanText(value, preferences.maxLength);
  return {
    deliveryId: facts.deliveryId,
    dropPreference:
      change.dropPreference === undefined
        ? (current?.dropPreference ?? null)
        : change.dropPreference,
    instructions: text(change.instructions, current?.instructions ?? null),
    safePlace: text(change.safePlace, current?.safePlace ?? null),
    changes,
    updatedAt: now,
    version: (current?.version ?? 0) + 1,
  };
}

// ---------------------------------------------------------------------------------------------
// Ratings

export const RATING_TARGETS = ['delivery', 'pickup', 'dropoff'] as const;
export type RatingTarget = (typeof RATING_TARGETS)[number];
export const REVIEW_STATUSES = ['none', 'open', 'closed'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export interface Rating {
  readonly id: Id<'Rating'>;
  readonly deliveryId: string;
  readonly target: RatingTarget;
  readonly score: number;
  readonly tags: readonly string[];
  readonly comment: string | null;
  readonly courierId: string | null;
  readonly merchantId: string;
  readonly sellerKey: string | null;
  readonly sellerName: string | null;
  /** The courier account that rated; null for the recipient. */
  readonly ratedBy: string | null;
  readonly createdAt: Temporal.Instant;
  readonly reviewStatus: ReviewStatus;
  readonly reviewNote: string | null;
  readonly reviewedBy: string | null;
  readonly reviewedAt: Temporal.Instant | null;
  readonly version: number;
}

export interface RatingInput {
  readonly id: Id<'Rating'>;
  readonly target: RatingTarget;
  readonly score: number;
  readonly tags: readonly string[];
  readonly comment?: string | null;
  /** The courier account rating a pickup or drop-off; absent for the recipient. */
  readonly ratedBy?: string;
}

export function tagsFor(settings: FeedbackSettings, target: RatingTarget): readonly RatingTag[] {
  return settings.ratings.tags[target];
}

/** When a rating is taken: the recipient's after delivery, the courier's once the stop is done. */
function ratingOpen(facts: DeliveryFacts, target: RatingTarget): Temporal.Instant | null {
  if (target === 'delivery') return facts.deliveredAt;
  if (target === 'pickup') return facts.pickedUpAt;
  return facts.endedAt !== null && facts.status !== 'CANCELLED' ? facts.endedAt : null;
}

/**
 * A new rating. The recipient rates a delivered delivery, a courier the pickup once it has the
 * parcel and the drop-off once the delivery ended (delivered or not), within the Market's days.
 * A score at or below the Market's threshold opens a review for a person.
 */
export function rate(
  input: RatingInput,
  facts: DeliveryFacts,
  settings: FeedbackSettings,
  now: Temporal.Instant,
): Rating {
  const { ratings } = settings;
  const byCourier = input.target !== 'delivery';
  if (byCourier ? !ratings.courierEnabled : !ratings.recipientEnabled) {
    fail('feedback.action-off', 'Ratings are turned off for the Market');
  }
  if (byCourier !== (input.ratedBy !== undefined)) {
    fail('feedback.rating-target', 'The recipient rates the delivery, the courier the stops');
  }
  if (!Number.isInteger(input.score) || input.score < 1 || input.score > 5) {
    fail('feedback.score-invalid', 'A score is a whole number from 1 to 5');
  }
  const opened = ratingOpen(facts, input.target);
  if (opened === null) fail('feedback.too-early', 'This cannot be rated yet');
  if (Temporal.Instant.compare(now, opened!.add({ hours: ratings.windowDays * 24 })) > 0) {
    fail('feedback.too-late', 'The time to rate this has passed');
  }
  const known = new Set(tagsFor(settings, input.target).map((tag) => tag.code));
  const tags = [...new Set(input.tags)];
  if (tags.length !== input.tags.length || tags.some((tag) => !known.has(tag))) {
    fail('feedback.tag-unknown', 'A tag is not one of the Market’s tags');
  }
  const comment =
    ratings.commentMaxLength === 0
      ? input.comment === undefined || input.comment === null || input.comment.trim() === ''
        ? null
        : fail('feedback.text-too-long', 'Comments are turned off')
      : cleanText(input.comment, ratings.commentMaxLength);
  return {
    id: input.id,
    deliveryId: facts.deliveryId,
    target: input.target,
    score: input.score,
    tags,
    comment,
    courierId: facts.courierId,
    merchantId: facts.merchantId,
    sellerKey: facts.sellerName.trim() === '' ? null : sellerKeyOf(facts.sellerName),
    sellerName: facts.sellerName.trim() === '' ? null : facts.sellerName.trim().slice(0, 200),
    ratedBy: input.ratedBy ?? null,
    createdAt: now,
    reviewStatus: input.score <= ratings.reviewAtOrBelow ? 'open' : 'none',
    reviewNote: null,
    reviewedBy: null,
    reviewedAt: null,
    version: 1,
  };
}

/** A person closes the review of a low rating, with a note of what they did. */
export function closeReview(
  rating: Rating,
  admin: string,
  note: string | null,
  now: Temporal.Instant,
): Rating {
  if (rating.reviewStatus !== 'open') fail('feedback.review-not-open', 'No open review');
  return {
    ...rating,
    reviewStatus: 'closed',
    reviewNote: cleanText(note, 1000),
    reviewedBy: admin,
    reviewedAt: now,
    version: rating.version + 1,
  };
}

// ---------------------------------------------------------------------------------------------
// Problem reports

export interface Problem {
  readonly id: Id<'Problem'>;
  readonly deliveryId: string;
  readonly merchantId: string;
  readonly courierId: string | null;
  readonly type: RecipientProblemType;
  readonly comment: string | null;
  readonly status: 'open' | 'closed';
  readonly createdAt: Temporal.Instant;
  readonly closedBy: string | null;
  readonly closedAt: Temporal.Instant | null;
  readonly closeNote: string | null;
  readonly version: number;
}

/** The recipient reports a problem: not on a cancelled delivery, at most the Market's number. */
export function reportProblem(
  input: {
    readonly id: Id<'Problem'>;
    readonly type: string;
    readonly comment?: string | null;
  },
  reportedBefore: number,
  facts: DeliveryFacts,
  settings: FeedbackSettings,
  now: Temporal.Instant,
): Problem {
  const { problems, actions, ratings } = settings;
  if (!actions.reportProblem) fail('feedback.action-off', 'This is turned off for the Market');
  if (phaseOf(facts.status) === 'cancelled') {
    fail('feedback.delivery-cancelled', 'The delivery was cancelled');
  }
  if (
    facts.endedAt !== null &&
    Temporal.Instant.compare(now, facts.endedAt.add({ hours: ratings.windowDays * 24 })) > 0
  ) {
    fail('feedback.too-late', 'The time to report a problem has passed');
  }
  if (!(problems.types as readonly string[]).includes(input.type)) {
    fail('feedback.problem-type-unknown', 'Not one of the Market’s problem types');
  }
  if (reportedBefore >= problems.maxPerDelivery) {
    fail('feedback.too-many-problems', 'Enough problems were reported for this delivery');
  }
  return {
    id: input.id,
    deliveryId: facts.deliveryId,
    merchantId: facts.merchantId,
    courierId: facts.courierId,
    type: input.type as RecipientProblemType,
    comment:
      problems.commentMaxLength === 0 ? null : cleanText(input.comment, problems.commentMaxLength),
    status: 'open',
    createdAt: now,
    closedBy: null,
    closedAt: null,
    closeNote: null,
    version: 1,
  };
}

export function closeProblem(
  problem: Problem,
  admin: string,
  note: string | null,
  now: Temporal.Instant,
): Problem {
  if (problem.status !== 'open') fail('feedback.problem-closed', 'The problem is closed');
  return {
    ...problem,
    status: 'closed',
    closedBy: admin,
    closedAt: now,
    closeNote: cleanText(note, 1000),
    version: problem.version + 1,
  };
}

// ---------------------------------------------------------------------------------------------
// Requests for a new window

export const REQUEST_KINDS = ['reschedule', 'redelivery'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_STATUSES = ['sent', 'done', 'declined'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export interface WindowRequest {
  readonly id: Id<'FeedbackRequest'>;
  readonly deliveryId: string;
  readonly merchantId: string;
  readonly kind: RequestKind;
  readonly windowStart: Temporal.Instant;
  readonly windowEnd: Temporal.Instant;
  readonly status: RequestStatus;
  readonly createdAt: Temporal.Instant;
  readonly closedBy: string | null;
  readonly closedAt: Temporal.Instant | null;
  readonly version: number;
}

export interface Window {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/** The most windows the page offers. */
export const MAX_WINDOWS = 120;

const minutesOf = (hhmm: string): number => {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
};

/**
 * The windows a recipient may pick, in the Market's time zone: from `dayStart` to `dayEnd` each
 * day, `windowMinutes` long, starting at least `minLeadMinutes` from now and at most
 * `maxDaysAhead` days ahead. At most {@link MAX_WINDOWS}.
 */
export function windowsFor(
  settings: FeedbackSettings,
  timeZone: string,
  now: Temporal.Instant,
): readonly Window[] {
  const { minLeadMinutes, maxDaysAhead, windowMinutes, dayStart, dayEnd } = settings.reschedule;
  const earliest = now.add({ minutes: minLeadMinutes });
  const latest = now.add({ hours: maxDaysAhead * 24 });
  const today = now.toZonedDateTimeISO(timeZone).toPlainDate();
  const windows: Window[] = [];
  for (let day = 0; day <= maxDaysAhead && windows.length < MAX_WINDOWS; day += 1) {
    const date = today.add({ days: day });
    for (
      let minute = minutesOf(dayStart);
      minute + windowMinutes <= minutesOf(dayEnd) && windows.length < MAX_WINDOWS;
      minute += windowMinutes
    ) {
      const start = date
        .toZonedDateTime({
          timeZone,
          plainTime: Temporal.PlainTime.from({
            hour: Math.floor(minute / 60),
            minute: minute % 60,
          }),
        })
        .toInstant();
      if (Temporal.Instant.compare(start, earliest) < 0) continue;
      if (Temporal.Instant.compare(start, latest) > 0) break;
      windows.push({ start, end: start.add({ minutes: windowMinutes }) });
    }
  }
  return windows;
}

/** Which kind of request the delivery may take now, if any. */
export function requestKindFor(
  facts: DeliveryFacts,
  settings: FeedbackSettings,
): RequestKind | null {
  if (settings.actions.reschedule && isBeforePickup(facts.status)) return 'reschedule';
  if (settings.actions.redelivery && phaseOf(facts.status) === 'not_delivered') return 'redelivery';
  return null;
}

/**
 * The recipient asks for a new window: reschedule before pickup, redelivery after a failed
 * attempt. The window must be one {@link windowsFor} offers; at most `maxRequests` per delivery.
 */
export function requestWindow(
  input: {
    readonly id: Id<'FeedbackRequest'>;
    readonly kind: RequestKind;
    readonly windowStart: Temporal.Instant;
  },
  madeBefore: number,
  facts: DeliveryFacts,
  settings: FeedbackSettings,
  timeZone: string,
  now: Temporal.Instant,
): WindowRequest {
  const allowed = requestKindFor(facts, settings);
  if (allowed === null) fail('feedback.action-off', 'A new window cannot be asked for now');
  if (allowed !== input.kind) fail('feedback.request-kind', `Only a ${allowed} is possible now`);
  if (madeBefore >= settings.reschedule.maxRequests) {
    fail('feedback.too-many-requests', 'Enough requests were made for this delivery');
  }
  const window = windowsFor(settings, timeZone, now).find((offered) =>
    offered.start.equals(input.windowStart),
  );
  if (window === undefined) fail('feedback.window-invalid', 'Not one of the windows offered');
  return {
    id: input.id,
    deliveryId: facts.deliveryId,
    merchantId: facts.merchantId,
    kind: input.kind,
    windowStart: window!.start,
    windowEnd: window!.end,
    status: 'sent',
    createdAt: now,
    closedBy: null,
    closedAt: null,
    version: 1,
  };
}

export function closeRequest(
  request: WindowRequest,
  outcome: 'done' | 'declined',
  admin: string,
  now: Temporal.Instant,
): WindowRequest {
  if (request.status !== 'sent') fail('feedback.request-closed', 'The request is closed');
  return {
    ...request,
    status: outcome,
    closedBy: admin,
    closedAt: now,
    version: request.version + 1,
  };
}

// ---------------------------------------------------------------------------------------------
// Tips

export const TIP_STATUSES = ['pending', 'paid', 'failed', 'expired'] as const;
export type TipStatus = (typeof TIP_STATUSES)[number];

export interface Tip {
  readonly id: Id<'Tip'>;
  readonly deliveryId: string;
  readonly courierId: string;
  /** Minor units of `currency`, above zero. */
  readonly amount: number;
  readonly currency: string;
  readonly status: TipStatus;
  readonly provider: string | null;
  readonly providerRef: string | null;
  readonly createdAt: Temporal.Instant;
  readonly paidAt: Temporal.Instant | null;
  readonly version: number;
}

/** Whether the page offers a tip now: on, delivered by a courier, within the Market's hours. */
export function tipOpen(
  facts: DeliveryFacts,
  settings: FeedbackSettings,
  now: Temporal.Instant,
): boolean {
  const { tips } = settings;
  return (
    tips.enabled &&
    facts.deliveredAt !== null &&
    facts.courierId !== null &&
    Temporal.Instant.compare(now, facts.deliveredAt.add({ hours: tips.windowHours })) <= 0
  );
}

/** A tip for the courier: all of it goes to the courier, in the Market's currency. */
export function newTip(
  input: { readonly id: Id<'Tip'>; readonly amount: number },
  facts: DeliveryFacts,
  settings: FeedbackSettings,
  now: Temporal.Instant,
): Tip {
  if (!tipOpen(facts, settings, now)) fail('feedback.tip-closed', 'A tip is not possible now');
  if (
    !Number.isSafeInteger(input.amount) ||
    input.amount < 1 ||
    input.amount > settings.tips.maxMinor
  ) {
    fail('feedback.tip-amount', `A tip is from 1 to ${settings.tips.maxMinor} minor units`);
  }
  return {
    id: input.id,
    deliveryId: facts.deliveryId,
    courierId: facts.courierId!,
    amount: input.amount,
    currency: facts.currency,
    status: 'pending',
    provider: null,
    providerRef: null,
    createdAt: now,
    paidAt: null,
    version: 1,
  };
}

// ---------------------------------------------------------------------------------------------
// The proof photo

/** Whether the page shows the proof photo: on, delivered, within the Market's days. */
export function proofPhotoOpen(
  facts: DeliveryFacts,
  settings: FeedbackSettings,
  now: Temporal.Instant,
): boolean {
  return (
    settings.actions.proofPhoto &&
    facts.deliveredAt !== null &&
    Temporal.Instant.compare(
      now,
      facts.deliveredAt.add({ hours: settings.retention.proofPhotoDays * 24 }),
    ) <= 0
  );
}

// ---------------------------------------------------------------------------------------------
// Languages

/**
 * The page's language: the one asked for, else the recipient's (booking), else the first of the
 * browser's, else the Market's first. Only the Market's languages.
 */
export function pageLanguage(
  languages: readonly string[],
  asked: string | undefined,
  recipient: string | null,
  browser: readonly string[],
): string {
  const base = (tag: string) => tag.toLowerCase().split(/[-_]/u)[0] ?? '';
  const pick = (tag: string | null | undefined) =>
    tag === null || tag === undefined ? undefined : languages.find((lang) => lang === base(tag));
  return (
    pick(asked) ??
    pick(recipient) ??
    browser.map(pick).find((lang) => lang !== undefined) ??
    languages[0] ??
    'en'
  );
}

// ---------------------------------------------------------------------------------------------
// Summaries

/** One rating as a summary counts it. */
export interface RatingFact {
  readonly target: RatingTarget;
  readonly score: number;
  readonly tags: readonly string[];
  readonly courierId: string | null;
  readonly sellerKey: string | null;
  readonly sellerName: string | null;
}

export interface ScoreSummary {
  readonly count: number;
  /** Mean score to one decimal; null without ratings. */
  readonly average: number | null;
  /** How many ratings gave 1, 2, 3, 4 and 5. */
  readonly distribution: readonly [number, number, number, number, number];
}

export interface RatingSummary {
  readonly targets: Readonly<Record<RatingTarget, ScoreSummary>>;
  /** The recipients' ratings per courier, fewest-stars first. */
  readonly couriers: readonly (ScoreSummary & { readonly courierId: string })[];
  /** The couriers' pickup ratings per seller (the seller scorecard's pickup rating). */
  readonly sellers: readonly (ScoreSummary & {
    readonly sellerKey: string;
    readonly sellerName: string;
  })[];
  /** How often each tag was chosen, per target. */
  readonly tags: Readonly<Record<RatingTarget, Readonly<Record<string, number>>>>;
}

/** The most rows of each list a summary answers. */
export const MAX_SUMMARY_ROWS = 200;

function scoreSummary(scores: readonly number[]): ScoreSummary {
  const distribution: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (const score of scores) distribution[score - 1] = (distribution[score - 1] ?? 0) + 1;
  const sum = scores.reduce((total, score) => total + score, 0);
  return {
    count: scores.length,
    average: scores.length === 0 ? null : Math.round((sum * 10) / scores.length) / 10,
    distribution,
  };
}

const byAverage = (a: ScoreSummary, b: ScoreSummary) =>
  (a.average ?? 6) - (b.average ?? 6) || b.count - a.count;

export function summarize(facts: readonly RatingFact[]): RatingSummary {
  const scores = (target: RatingTarget) =>
    facts.filter((fact) => fact.target === target).map((fact) => fact.score);
  const grouped = new Map<string, number[]>();
  const sellers = new Map<string, { name: string; scores: number[] }>();
  const tags: Record<RatingTarget, Record<string, number>> = {
    delivery: {},
    pickup: {},
    dropoff: {},
  };
  for (const fact of facts) {
    for (const tag of fact.tags) tags[fact.target][tag] = (tags[fact.target][tag] ?? 0) + 1;
    if (fact.target === 'delivery' && fact.courierId !== null) {
      grouped.set(fact.courierId, [...(grouped.get(fact.courierId) ?? []), fact.score]);
    }
    if (fact.target === 'pickup' && fact.sellerKey !== null) {
      const seller = sellers.get(fact.sellerKey) ?? {
        name: fact.sellerName ?? fact.sellerKey,
        scores: [],
      };
      seller.scores.push(fact.score);
      sellers.set(fact.sellerKey, seller);
    }
  }
  return {
    targets: {
      delivery: scoreSummary(scores('delivery')),
      pickup: scoreSummary(scores('pickup')),
      dropoff: scoreSummary(scores('dropoff')),
    },
    couriers: [...grouped]
      .map(([courierId, list]) => ({ courierId, ...scoreSummary(list) }))
      .sort(byAverage)
      .slice(0, MAX_SUMMARY_ROWS),
    sellers: [...sellers]
      .map(([sellerKey, seller]) => ({
        sellerKey,
        sellerName: seller.name,
        ...scoreSummary(seller.scores),
      }))
      .sort(byAverage)
      .slice(0, MAX_SUMMARY_ROWS),
    tags,
  };
}

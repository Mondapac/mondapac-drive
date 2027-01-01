import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  DeliveryFacts,
  Preference,
  Problem,
  Rating,
  RatingFact,
  RatingTarget,
  RequestStatus,
  ReviewStatus,
  Tip,
  WindowRequest,
} from '../domain/feedback';
import type { FeedbackSettings } from '../domain/settings';

export interface Page<T> {
  readonly items: readonly T[];
  readonly total: number;
}

export interface RatingFilter {
  readonly reviewStatus?: ReviewStatus;
  readonly target?: RatingTarget;
  readonly courierId?: string;
  readonly maxScore?: number;
  readonly since?: Temporal.Instant;
  readonly skip: number;
  readonly take: number;
}

export interface StatusFilter<S extends string> {
  readonly status?: S;
  readonly skip: number;
  readonly take: number;
}

/** What the retention job removed. */
export interface PurgeCounts {
  readonly preferences: number;
  readonly ratings: number;
  readonly problems: number;
  readonly requests: number;
}

/** The most ratings one summary reads. */
export const SUMMARY_CAP = 50_000;

/**
 * Feedback's rows of one Market, inside the caller's unit of work (writes in a read-write unit).
 * An insert answers false, writing nothing, when the row's unique key is taken.
 */
export interface FeedbackRepository {
  preference(market: MarketContext, deliveryId: string): Promise<Preference | undefined>;
  /** False when the stored version is not `expectedVersion` (undefined: none stored yet). */
  savePreference(
    market: MarketContext,
    preference: Preference,
    expectedVersion: number | undefined,
  ): Promise<boolean>;

  insertRating(market: MarketContext, rating: Rating): Promise<boolean>;
  rating(market: MarketContext, id: Id<'Rating'>): Promise<Rating | undefined>;
  ratingsOf(market: MarketContext, deliveryId: string): Promise<Rating[]>;
  updateRating(market: MarketContext, rating: Rating, expectedVersion: number): Promise<boolean>;
  /** Newest first. */
  listRatings(market: MarketContext, filter: RatingFilter): Promise<Page<Rating>>;
  /** Made at or after `since`, at most {@link SUMMARY_CAP}. */
  ratingFactsSince(market: MarketContext, since: Temporal.Instant): Promise<RatingFact[]>;

  insertProblem(market: MarketContext, problem: Problem): Promise<void>;
  problem(market: MarketContext, id: Id<'Problem'>): Promise<Problem | undefined>;
  problemsOf(market: MarketContext, deliveryId: string): Promise<Problem[]>;
  updateProblem(market: MarketContext, problem: Problem, expectedVersion: number): Promise<boolean>;
  listProblems(
    market: MarketContext,
    filter: StatusFilter<'open' | 'closed'>,
  ): Promise<Page<Problem>>;

  insertRequest(market: MarketContext, request: WindowRequest): Promise<void>;
  request(market: MarketContext, id: Id<'FeedbackRequest'>): Promise<WindowRequest | undefined>;
  requestsOf(market: MarketContext, deliveryId: string): Promise<WindowRequest[]>;
  updateRequest(
    market: MarketContext,
    request: WindowRequest,
    expectedVersion: number,
  ): Promise<boolean>;
  listRequests(
    market: MarketContext,
    filter: StatusFilter<RequestStatus>,
  ): Promise<Page<WindowRequest>>;

  /** False when the delivery has a tip pending or paid already. */
  insertTip(market: MarketContext, tip: Tip): Promise<boolean>;
  tipsOf(market: MarketContext, deliveryId: string): Promise<Tip[]>;
  updateTip(market: MarketContext, tip: Tip, expectedVersion: number): Promise<boolean>;
  listTips(market: MarketContext, skip: number, take: number): Promise<Page<Tip>>;

  /** Removes up to `batch` rows of each kind older than the cut-offs. */
  purge(
    market: MarketContext,
    cutoffs: { readonly instructions: Temporal.Instant; readonly feedback: Temporal.Instant },
    batch: number,
  ): Promise<PurgeCounts>;
}
export const FEEDBACK_REPOSITORY = Symbol('FeedbackRepository');

/** A proof photo's bytes. */
export interface PhotoBytes {
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

/**
 * What feedback reads of a delivery, without the UseCaseGate (delivery's ungated contract):
 * every caller is authorised by feedback's own use case first. Call outside any open unit.
 */
export interface DeliveryFactsReader {
  of(market: MarketContext, deliveryId: string): Promise<DeliveryFacts | undefined>;
  /** The newest proof photo of a delivered delivery; `unavailable` when storage is down. */
  proofPhoto(
    market: MarketContext,
    deliveryId: string,
  ): Promise<PhotoBytes | undefined | 'unavailable'>;
}
export const DELIVERY_FACTS = Symbol('DeliveryFactsReader');

/** The delivery a tracking link names, or undefined for an unknown, malformed or expired link. */
export interface TrackingLinks {
  resolve(context: CallContext, token: string): Promise<string | undefined>;
}
export const TRACKING_LINKS = Symbol('TrackingLinks');

export interface FeedbackConfiguration {
  readonly settings: FeedbackSettings;
  readonly timeZone: string;
}

export interface FeedbackSettingsProvider {
  get(marketId: MarketId): FeedbackConfiguration;
}
export const FEEDBACK_SETTINGS = Symbol('FeedbackSettingsProvider');

/**
 * Takes a tip's payment (handoff 105's payment gateway, a payment link). Until a gateway is
 * configured for the Market, `available` is false and the page offers no tip.
 */
export interface TipCheckout {
  available(marketId: MarketId): boolean;
  /** A payment page for the tip, or undefined when the gateway refused it. */
  start(
    context: CallContext,
    tip: Tip,
  ): Promise<
    { readonly url: string; readonly provider: string; readonly providerRef: string } | undefined
  >;
}
export const TIP_CHECKOUT = Symbol('TipCheckout');

/** Everything a feedback use case works with. */
export interface FeedbackDependencies {
  readonly repository: FeedbackRepository;
  readonly deliveries: DeliveryFactsReader;
  readonly links: TrackingLinks;
  readonly settings: FeedbackSettingsProvider;
  readonly tips: TipCheckout;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

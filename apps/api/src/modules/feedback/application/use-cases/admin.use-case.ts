import { Logger } from '@nestjs/common';
import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { FEEDBACK_MANAGE, FEEDBACK_VIEW } from '../../contracts/permissions';
import { problemClosed, requestClosed, reviewClosed } from '../../domain/audit-actions';
import {
  closeProblem,
  closeReview,
  closeRequest,
  summarize,
  type Preference,
  type Problem,
  type Rating,
  type RatingSummary,
  type RatingTarget,
  type RequestStatus,
  type ReviewStatus,
  type Tip,
  type WindowRequest,
} from '../../domain/feedback';
import {
  ACCESS_DENIED,
  CHANGED_CONCURRENTLY,
  PROBLEM_NOT_FOUND,
  RATING_NOT_FOUND,
  refusingBrokenRules,
  REQUEST_NOT_FOUND,
  type FeedbackFailure,
} from '../failure';
import { SUMMARY_CAP, type FeedbackDependencies, type Page, type PurgeCounts } from '../ports';

// The panel's side of feedback (handoff 95): the review list of low ratings (a person decides
// what, if anything, follows: never an automatic action on a courier), problem reports, requests
// for a new window, tips, a summary per courier and per seller, and one delivery's feedback.
// Reads need `feedback.feedback.view`; closing needs `feedback.feedback.manage` and is audited.

type Outcome<T> = Promise<Result<T, FeedbackFailure>>;

const adminOf = (context: CallContext): string | undefined =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin'
    ? context.actor.accountId
    : undefined;

const VIEW = { kind: 'permissions', allOf: [FEEDBACK_VIEW.key] } as const;
const MANAGE = { kind: 'permissions', allOf: [FEEDBACK_MANAGE.key] } as const;

function readOnly<T>(
  deps: FeedbackDependencies,
  context: CallContext,
  work: () => Promise<T>,
): Outcome<T> {
  return deps.unitOfWork.run(context.market, async () => ok(await work()), { readOnly: true });
}

export interface RatingListInput {
  readonly reviewStatus?: ReviewStatus;
  readonly target?: RatingTarget;
  readonly courierId?: string;
  readonly maxScore?: number;
  readonly days?: number;
  readonly skip: number;
  readonly take: number;
}

/** Ratings, newest first; `reviewStatus: open` is the review list. */
export class ListRatings extends UseCase<RatingListInput, Page<Rating>, FeedbackFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.list-ratings',
    rule: VIEW,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RatingListInput): Outcome<Page<Rating>> {
    if (adminOf(context) === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input);
  }

  private run(context: CallContext, input: RatingListInput): Outcome<Page<Rating>> {
    const { days, ...filter } = input;
    const since =
      days === undefined ? undefined : this.deps.clock.now().subtract({ hours: days * 24 });
    return readOnly(this.deps, context, () =>
      this.deps.repository.listRatings(context.market, {
        ...filter,
        ...(since === undefined ? {} : { since }),
      }),
    );
  }
}

/** A person closes the review of a low rating, with what they did. Audited. */
export class CloseReview extends UseCase<
  { readonly ratingId: Id<'Rating'>; readonly note?: string | null },
  Rating,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.close-review',
    rule: MANAGE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly ratingId: Id<'Rating'>; readonly note?: string | null },
  ): Outcome<Rating> {
    const admin = adminOf(context);
    if (admin === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input, admin);
  }

  private run(
    context: CallContext,
    input: { readonly ratingId: Id<'Rating'>; readonly note?: string | null },
    admin: string,
  ): Outcome<Rating> {
    const { market } = context;
    const { repository, audit, clock, unitOfWork } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const rating = await repository.rating(market, input.ratingId);
        if (rating === undefined) return err(RATING_NOT_FOUND);
        const closed = closeReview(rating, admin, input.note ?? null, clock.now());
        if (!(await repository.updateRating(market, closed, rating.version))) {
          return err(CHANGED_CONCURRENTLY);
        }
        await audit.record(
          context,
          reviewClosed.entry(rating.id, { after: { score: rating.score } }),
        );
        return ok(closed);
      }),
    );
  }
}

/** The ratings of the last days added up: per target, per courier, per seller, per tag. */
export class ViewRatingSummary extends UseCase<
  { readonly days: number },
  RatingSummary & { readonly days: number; readonly capped: boolean },
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.view-rating-summary',
    rule: VIEW,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly days: number },
  ): Outcome<RatingSummary & { readonly days: number; readonly capped: boolean }> {
    if (adminOf(context) === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input);
  }

  private async run(
    context: CallContext,
    input: { readonly days: number },
  ): Outcome<RatingSummary & { readonly days: number; readonly capped: boolean }> {
    const since = this.deps.clock.now().subtract({ hours: input.days * 24 });
    const facts = await readOnly(this.deps, context, () =>
      this.deps.repository.ratingFactsSince(context.market, since),
    );
    if (!facts.ok) return facts;
    return ok({
      ...summarize(facts.value),
      days: input.days,
      capped: facts.value.length >= SUMMARY_CAP,
    });
  }
}

export interface StatusListInput<S extends string> {
  readonly status?: S;
  readonly skip: number;
  readonly take: number;
}

export class ListProblems extends UseCase<
  StatusListInput<'open' | 'closed'>,
  Page<Problem>,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.list-problems',
    rule: VIEW,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: StatusListInput<'open' | 'closed'>,
  ): Outcome<Page<Problem>> {
    if (adminOf(context) === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input);
  }

  private run(context: CallContext, input: StatusListInput<'open' | 'closed'>) {
    return readOnly(this.deps, context, () =>
      this.deps.repository.listProblems(context.market, input),
    );
  }
}

/** A person closes a problem report, with a note. Audited. */
export class CloseProblem extends UseCase<
  { readonly problemId: Id<'Problem'>; readonly note?: string | null },
  Problem,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.close-problem',
    rule: MANAGE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly problemId: Id<'Problem'>; readonly note?: string | null },
  ): Outcome<Problem> {
    const admin = adminOf(context);
    if (admin === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input, admin);
  }

  private run(
    context: CallContext,
    input: { readonly problemId: Id<'Problem'>; readonly note?: string | null },
    admin: string,
  ): Outcome<Problem> {
    const { market } = context;
    const { repository, audit, clock, unitOfWork } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const problem = await repository.problem(market, input.problemId);
        if (problem === undefined) return err(PROBLEM_NOT_FOUND);
        const closed = closeProblem(problem, admin, input.note ?? null, clock.now());
        if (!(await repository.updateProblem(market, closed, problem.version))) {
          return err(CHANGED_CONCURRENTLY);
        }
        await audit.record(context, problemClosed.entry(problem.id, {}));
        return ok(closed);
      }),
    );
  }
}

export class ListRequests extends UseCase<
  StatusListInput<RequestStatus>,
  Page<WindowRequest>,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.list-requests',
    rule: VIEW,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: StatusListInput<RequestStatus>,
  ): Outcome<Page<WindowRequest>> {
    if (adminOf(context) === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input);
  }

  private run(context: CallContext, input: StatusListInput<RequestStatus>) {
    return readOnly(this.deps, context, () =>
      this.deps.repository.listRequests(context.market, input),
    );
  }
}

/** A person records what became of a request: done (rebooked) or declined. Audited. */
export class CloseRequest extends UseCase<
  { readonly requestId: Id<'FeedbackRequest'>; readonly outcome: 'done' | 'declined' },
  WindowRequest,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.close-request',
    rule: MANAGE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly requestId: Id<'FeedbackRequest'>; readonly outcome: 'done' | 'declined' },
  ): Outcome<WindowRequest> {
    const admin = adminOf(context);
    if (admin === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input, admin);
  }

  private run(
    context: CallContext,
    input: { readonly requestId: Id<'FeedbackRequest'>; readonly outcome: 'done' | 'declined' },
    admin: string,
  ): Outcome<WindowRequest> {
    const { market } = context;
    const { repository, audit, clock, unitOfWork } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const request = await repository.request(market, input.requestId);
        if (request === undefined) return err(REQUEST_NOT_FOUND);
        const closed = closeRequest(request, input.outcome, admin, clock.now());
        if (!(await repository.updateRequest(market, closed, request.version))) {
          return err(CHANGED_CONCURRENTLY);
        }
        await audit.record(
          context,
          requestClosed.entry(request.id, { after: { outcome: input.outcome } }),
        );
        return ok(closed);
      }),
    );
  }
}

export class ListTips extends UseCase<
  { readonly skip: number; readonly take: number },
  Page<Tip>,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.list-tips',
    rule: VIEW,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly skip: number; readonly take: number },
  ): Outcome<Page<Tip>> {
    if (adminOf(context) === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input);
  }

  private run(context: CallContext, input: { readonly skip: number; readonly take: number }) {
    return readOnly(this.deps, context, () =>
      this.deps.repository.listTips(context.market, input.skip, input.take),
    );
  }
}

export interface DeliveryFeedback {
  readonly preference: Preference | null;
  readonly ratings: readonly Rating[];
  readonly problems: readonly Problem[];
  readonly requests: readonly WindowRequest[];
  readonly tips: readonly Tip[];
}

/** Everything said about one delivery, for its page in the panel. */
export class ViewDeliveryFeedback extends UseCase<
  { readonly deliveryId: string },
  DeliveryFeedback,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.view-delivery-feedback',
    rule: VIEW,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly deliveryId: string },
  ): Outcome<DeliveryFeedback> {
    if (adminOf(context) === undefined) return Promise.resolve(err(ACCESS_DENIED));
    return this.run(context, input);
  }

  private run(context: CallContext, input: { readonly deliveryId: string }) {
    const { market } = context;
    const { repository } = this.deps;
    return readOnly(this.deps, context, async () => ({
      preference: (await repository.preference(market, input.deliveryId)) ?? null,
      ratings: await repository.ratingsOf(market, input.deliveryId),
      problems: await repository.problemsOf(market, input.deliveryId),
      requests: await repository.requestsOf(market, input.deliveryId),
      tips: await repository.tipsOf(market, input.deliveryId),
    }));
  }
}

// ---------------------------------------------------------------------------------------------
// Retention

export const PURGE_BATCH = 500;
const MAX_BATCHES = 40;

/**
 * Removes the recipient's instructions `retention.instructionsDays` after the last change, and
 * ratings, problem reports and requests older than `retention.feedbackDays`. Rule `system`, a
 * daily job. Tips are money records and stay.
 */
export class PurgeFeedback extends UseCase<Record<string, never>, PurgeCounts, FeedbackFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.purge',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PurgeFeedback');

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Outcome<PurgeCounts> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const { retention } = this.deps.settings.get(market.marketId).settings;
    const now = this.deps.clock.now();
    const cutoffs = {
      instructions: now.subtract({ hours: retention.instructionsDays * 24 }),
      feedback: now.subtract({ hours: retention.feedbackDays * 24 }),
    };
    const total = { preferences: 0, ratings: 0, problems: 0, requests: 0 };
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const done = await this.deps.unitOfWork.run(market, async () =>
        ok(await this.deps.repository.purge(market, cutoffs, PURGE_BATCH)),
      );
      if (!done.ok) return done;
      for (const kind of Object.keys(total) as (keyof PurgeCounts)[]) {
        total[kind] += done.value[kind];
      }
      if (Object.values(done.value).every((count) => count < PURGE_BATCH)) break;
    }
    this.#logger.log({
      msg: 'feedback.purged',
      ...total,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(total);
  }
}

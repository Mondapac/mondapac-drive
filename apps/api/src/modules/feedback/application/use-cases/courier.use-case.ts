import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { FEEDBACK_RATE } from '../../contracts/permissions';
import {
  phaseOf,
  rate,
  type DeliveryFacts,
  type DropPreference,
  type Rating,
  type RatingTag,
} from '../../domain/feedback';
import {
  ACCESS_DENIED,
  ALREADY_RATED,
  DELIVERY_NOT_FOUND,
  NOT_YOUR_DELIVERY,
  refusingBrokenRules,
  type FeedbackFailure,
} from '../failure';
import type { FeedbackDependencies } from '../ports';

// The courier's side of feedback (handoff 95): the recipient's instructions, safe place and
// drop-off choice while the courier carries the delivery, and the courier's ratings of the
// pickup (the seller's readiness, which feeds the seller scorecard) and of the drop-off. Only
// the delivery's own courier. A rating never changes anything about a courier (Fair Work).

type Outcome<T> = Promise<Result<T, FeedbackFailure>>;

const courierOf = (context: CallContext): string | undefined =>
  context.actor.kind === 'authenticated' && context.actor.population === 'courier'
    ? context.actor.accountId
    : undefined;

async function ownDelivery(
  deps: FeedbackDependencies,
  context: CallContext,
  deliveryId: string,
): Promise<Result<DeliveryFacts, FeedbackFailure>> {
  const courier = courierOf(context);
  if (courier === undefined) return err(ACCESS_DENIED);
  const facts = await deps.deliveries.of(context.market, deliveryId);
  // Another courier's delivery answers as a missing one: no id oracle.
  if (facts === undefined) return err(DELIVERY_NOT_FOUND);
  if (facts.courierId !== courier) return err(NOT_YOUR_DELIVERY);
  // While it runs, only the courier assigned now: one taken off the job sees nothing (Hassan M1).
  if (phaseOf(facts.status) === 'running' && facts.currentCourierId !== courier) {
    return err(NOT_YOUR_DELIVERY);
  }
  return ok(facts);
}

export interface CourierFeedbackView {
  /** The recipient's wishes while the courier carries it; null when none or once it ended. */
  readonly recipient: {
    readonly dropPreference: DropPreference | null;
    readonly instructions: string | null;
    readonly safePlace: string | null;
  } | null;
  readonly enabled: boolean;
  readonly pickup: Rating | null;
  readonly dropoff: Rating | null;
  readonly tags: { readonly pickup: readonly RatingTag[]; readonly dropoff: readonly RatingTag[] };
  readonly commentMaxLength: number;
}

/** What the courier app shows of feedback on a job. Rule `[feedback.rating.create]`. */
export class ViewCourierFeedback extends UseCase<
  { readonly deliveryId: string },
  CourierFeedbackView,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.view-courier-feedback',
    rule: { kind: 'permissions', allOf: [FEEDBACK_RATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryId: string },
  ): Outcome<CourierFeedbackView> {
    const { deps } = this;
    const own = await ownDelivery(deps, context, input.deliveryId);
    if (!own.ok) return own;
    const facts = own.value;
    const { market } = context;
    const { settings } = deps.settings.get(market.marketId);
    const read = await deps.unitOfWork.run(
      market,
      async () =>
        ok({
          preference: await deps.repository.preference(market, facts.deliveryId),
          ratings: await deps.repository.ratingsOf(market, facts.deliveryId),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { preference, ratings } = read.value;
    const running = phaseOf(facts.status) === 'running';
    return ok({
      recipient:
        running && preference !== undefined
          ? {
              dropPreference: preference.dropPreference,
              instructions: preference.instructions,
              safePlace: preference.safePlace,
            }
          : null,
      enabled: settings.ratings.courierEnabled,
      pickup: ratings.find((rating) => rating.target === 'pickup') ?? null,
      dropoff: ratings.find((rating) => rating.target === 'dropoff') ?? null,
      tags: { pickup: settings.ratings.tags.pickup, dropoff: settings.ratings.tags.dropoff },
      commentMaxLength: settings.ratings.commentMaxLength,
    });
  }
}

export interface RateStopInput {
  readonly deliveryId: string;
  readonly target: 'pickup' | 'dropoff';
  readonly score: number;
  readonly tags: readonly string[];
  readonly comment?: string | null;
}

/** The courier rates the pickup or the drop-off of its own delivery, once each. */
export class RateStop extends UseCase<RateStopInput, Rating, FeedbackFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.rate-stop',
    rule: { kind: 'permissions', allOf: [FEEDBACK_RATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: RateStopInput): Outcome<Rating> {
    const { deps } = this;
    const own = await ownDelivery(deps, context, input.deliveryId);
    if (!own.ok) return own;
    const { market } = context;
    const { settings } = deps.settings.get(market.marketId);
    return deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const rating = rate(
          {
            id: deps.ids.next<'Rating'>(),
            target: input.target,
            score: input.score,
            tags: input.tags,
            ratedBy: courierOf(context)!,
            ...(input.comment === undefined ? {} : { comment: input.comment }),
          },
          own.value,
          settings,
          deps.clock.now(),
        );
        if (!(await deps.repository.insertRating(market, rating))) return err(ALREADY_RATED);
        return ok(rating);
      }),
    );
  }
}

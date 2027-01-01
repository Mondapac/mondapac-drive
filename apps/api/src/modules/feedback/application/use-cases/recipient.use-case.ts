import {
  err,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { problemReportedEvent, requestMadeEvent } from '../../domain/events';
import {
  changePreference,
  newTip,
  pageLanguage,
  phaseOf,
  proofPhotoOpen,
  rate,
  reportProblem,
  requestKindFor,
  requestWindow,
  tipOpen,
  windowsFor,
  type DeliveryFacts,
  type DropPreference,
  type Phase,
  type Preference,
  type PreferenceChange,
  type Rating,
  type RatingTag,
  type RequestKind,
  type Tip,
  type Window,
  type WindowRequest,
} from '../../domain/feedback';
import type { RecipientProblemType } from '../../domain/settings';
import {
  ALREADY_RATED,
  CHANGED_CONCURRENTLY,
  LINK_UNAVAILABLE,
  PHOTO_NOT_FOUND,
  refusingBrokenRules,
  STORAGE_UNAVAILABLE,
  TIP_TAKEN,
  TIP_UNAVAILABLE,
  type FeedbackFailure,
} from '../failure';
import type { FeedbackConfiguration, FeedbackDependencies, PhotoBytes } from '../ports';

// The recipient's side of feedback, on the tracking page (handoff 95). No login: the tracking
// link's token is the credential, as for the page itself and its chat (handoff 90); an unknown, a
// malformed and an expired link get one answer. Each action is a Market setting; every text is
// bounded and cleaned; each kind of write has a per-delivery cap.

type Outcome<T> = Promise<Result<T, FeedbackFailure>>;

const RULE = { kind: 'anonymous' } as const;

interface Linked {
  readonly facts: DeliveryFacts;
  readonly config: FeedbackConfiguration;
}

/** The delivery behind a token, with the Market's settings; undefined for any unusable link. */
async function linked(
  deps: FeedbackDependencies,
  context: CallContext,
  token: string,
): Promise<Linked | undefined> {
  const deliveryId = await deps.links.resolve(context, token);
  if (deliveryId === undefined) return undefined;
  const facts = await deps.deliveries.of(context.market, deliveryId);
  if (facts === undefined) return undefined;
  return { facts, config: deps.settings.get(context.market.marketId) };
}

export interface RecipientActions {
  readonly instructions: boolean;
  readonly dropPreference: boolean;
  readonly reschedule: boolean;
  readonly redelivery: boolean;
  readonly proofPhoto: boolean;
  readonly reportProblem: boolean;
  readonly rate: boolean;
  readonly tip: boolean;
}

/** What the tracking page shows and offers the recipient for one delivery. */
export interface RecipientFeedbackView {
  readonly phase: Phase;
  /** The page's language, and the Market's languages for the switcher. */
  readonly language: string;
  readonly languages: readonly string[];
  readonly actions: RecipientActions;
  readonly preferences: {
    readonly dropPreference: DropPreference | null;
    readonly instructions: string | null;
    readonly safePlace: string | null;
    readonly maxLength: number;
    readonly changesLeft: number;
  };
  /** The windows a new one may be picked from, while a request is possible. */
  readonly windows: readonly Window[];
  readonly requests: readonly WindowRequest[];
  readonly requestsLeft: number;
  readonly rating: Rating | null;
  readonly ratingTags: readonly RatingTag[];
  readonly commentMaxLength: number;
  readonly problemTypes: readonly RecipientProblemType[];
  readonly problemsLeft: number;
  readonly problemCommentMaxLength: number;
  readonly tip: {
    readonly presets: readonly number[];
    readonly max: number;
    readonly currency: string;
    readonly given: { readonly amount: number; readonly status: Tip['status'] } | null;
  } | null;
}

export interface ViewRecipientFeedbackInput {
  readonly token: string;
  /** `?lang=` of the page. */
  readonly language?: string;
  /** The browser's languages, most wanted first. */
  readonly browserLanguages?: readonly string[];
}

/** The tracking page's feedback panel. Rule `anonymous`, the token as credential. */
export class ViewRecipientFeedback extends UseCase<
  ViewRecipientFeedbackInput,
  RecipientFeedbackView,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.view-recipient-feedback',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ViewRecipientFeedbackInput,
  ): Outcome<RecipientFeedbackView> {
    const { deps } = this;
    const found = await linked(deps, context, input.token);
    if (found === undefined) return err(LINK_UNAVAILABLE);
    const { facts, config } = found;
    const { market } = context;
    const stored = await deps.unitOfWork.run(
      market,
      async () =>
        ok({
          preference: await deps.repository.preference(market, facts.deliveryId),
          ratings: await deps.repository.ratingsOf(market, facts.deliveryId),
          problems: (await deps.repository.problemsOf(market, facts.deliveryId)).length,
          requests: await deps.repository.requestsOf(market, facts.deliveryId),
          tips: await deps.repository.tipsOf(market, facts.deliveryId),
        }),
      { readOnly: true },
    );
    if (!stored.ok) return err(LINK_UNAVAILABLE);
    return ok(
      recipientView(facts, config, stored.value, deps.clock.now(), {
        tipsAvailable: deps.tips.available(market.marketId),
        language: pageLanguage(
          config.settings.languages,
          input.language,
          facts.recipientLanguage,
          input.browserLanguages ?? [],
        ),
      }),
    );
  }
}

/** The view of one delivery's feedback for its recipient: pure, for tests. */
export function recipientView(
  facts: DeliveryFacts,
  config: FeedbackConfiguration,
  stored: {
    readonly preference: Preference | undefined;
    readonly ratings: readonly Rating[];
    readonly problems: number;
    readonly requests: readonly WindowRequest[];
    readonly tips: readonly Tip[];
  },
  now: Temporal.Instant,
  options: { readonly tipsAvailable: boolean; readonly language: string },
): RecipientFeedbackView {
  const { settings, timeZone } = config;
  const phase = phaseOf(facts.status);
  const editable = phase === 'running' && facts.status !== 'AT_DROPOFF';
  const requestKind = requestKindFor(facts, settings);
  const requestsLeft = Math.max(0, settings.reschedule.maxRequests - stored.requests.length);
  const rating = stored.ratings.find((entry) => entry.target === 'delivery') ?? null;
  const rateOpen =
    settings.ratings.recipientEnabled &&
    rating === null &&
    facts.deliveredAt !== null &&
    now.epochMilliseconds <=
      facts.deliveredAt.add({ hours: settings.ratings.windowDays * 24 }).epochMilliseconds;
  const problemsLeft = Math.max(0, settings.problems.maxPerDelivery - stored.problems);
  const live = stored.tips.find((tip) => tip.status === 'pending' || tip.status === 'paid');
  const tipOffered = options.tipsAvailable && tipOpen(facts, settings, now);
  const preference = stored.preference;
  return {
    phase,
    language: options.language,
    languages: settings.languages,
    actions: {
      instructions: settings.actions.instructions && editable,
      dropPreference: settings.actions.dropPreference && editable,
      reschedule: requestKind === 'reschedule' && requestsLeft > 0,
      redelivery: requestKind === 'redelivery' && requestsLeft > 0,
      proofPhoto: proofPhotoOpen(facts, settings, now),
      reportProblem: settings.actions.reportProblem && phase !== 'cancelled' && problemsLeft > 0,
      rate: rateOpen,
      tip: tipOffered && live === undefined,
    },
    preferences: {
      dropPreference: preference?.dropPreference ?? null,
      // The recipient's own words, shown back to the link holder only while it runs.
      instructions: editable ? (preference?.instructions ?? null) : null,
      safePlace: editable ? (preference?.safePlace ?? null) : null,
      maxLength: settings.preferences.maxLength,
      changesLeft: Math.max(0, settings.preferences.maxChanges - (preference?.changes ?? 0)),
    },
    windows: requestKind !== null && requestsLeft > 0 ? windowsFor(settings, timeZone, now) : [],
    requests: stored.requests,
    requestsLeft,
    rating,
    ratingTags: settings.ratings.tags.delivery,
    commentMaxLength: settings.ratings.commentMaxLength,
    problemTypes: settings.problems.types,
    problemsLeft,
    problemCommentMaxLength: settings.problems.commentMaxLength,
    tip:
      tipOffered || live !== undefined
        ? {
            presets: settings.tips.presetsMinor,
            max: settings.tips.maxMinor,
            currency: facts.currency,
            given: live === undefined ? null : { amount: live.amount, status: live.status },
          }
        : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Writes

/** Resolves the link, then runs one recipient write inside the unit of work. */
async function recipientWrite<I extends { readonly token: string }, O>(
  deps: FeedbackDependencies,
  context: CallContext,
  input: I,
  write: (found: Linked) => Outcome<O>,
): Outcome<O> {
  const found = await linked(deps, context, input.token);
  if (found === undefined) return err(LINK_UNAVAILABLE);
  return deps.unitOfWork.run(context.market, () => refusingBrokenRules(() => write(found)));
}

export type ChangePreferencesInput = PreferenceChange & { readonly token: string };

/** The recipient's instructions, safe place and drop-off choice while it runs. */
export class ChangeRecipientPreferences extends UseCase<
  ChangePreferencesInput,
  Preference,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.change-recipient-preferences',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ChangePreferencesInput): Outcome<Preference> {
    return recipientWrite(this.deps, context, input, (found) => this.write(context, input, found));
  }

  private async write(
    context: CallContext,
    input: ChangePreferencesInput,
    { facts, config }: Linked,
  ): Outcome<Preference> {
    const { market } = context;
    const { repository, clock } = this.deps;
    const current = await repository.preference(market, facts.deliveryId);
    const { token, ...change } = input;
    void token;
    const next = changePreference(current, change, facts, config.settings, clock.now());
    if (!(await repository.savePreference(market, next, current?.version))) {
      return err(CHANGED_CONCURRENTLY);
    }
    return ok(next);
  }
}

export interface RequestWindowInput {
  readonly token: string;
  readonly kind: RequestKind;
  readonly windowStart: Temporal.Instant;
}

/** A new window: reschedule before pickup, redelivery after a failed attempt (merchant webhook). */
export class RequestNewWindow extends UseCase<RequestWindowInput, WindowRequest, FeedbackFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.request-new-window',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RequestWindowInput): Outcome<WindowRequest> {
    return recipientWrite(this.deps, context, input, (found) => this.write(context, input, found));
  }

  private async write(
    context: CallContext,
    input: RequestWindowInput,
    { facts, config }: Linked,
  ): Outcome<WindowRequest> {
    const { market } = context;
    const { repository, outbox, ids, clock } = this.deps;
    const before = await repository.requestsOf(market, facts.deliveryId);
    const request = requestWindow(
      { id: ids.next<'FeedbackRequest'>(), kind: input.kind, windowStart: input.windowStart },
      before.length,
      facts,
      config.settings,
      config.timeZone,
      clock.now(),
    );
    await repository.insertRequest(market, request);
    await outbox.append(context, [requestMadeEvent(request)]);
    return ok(request);
  }
}

export interface RateDeliveryInput {
  readonly token: string;
  readonly score: number;
  readonly tags: readonly string[];
  readonly comment?: string | null;
}

/** The recipient rates a delivered delivery, once. A low score opens a review for a person. */
export class RateDelivery extends UseCase<RateDeliveryInput, Rating, FeedbackFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.rate-delivery',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RateDeliveryInput): Outcome<Rating> {
    return recipientWrite(this.deps, context, input, (found) => this.write(context, input, found));
  }

  private async write(
    context: CallContext,
    input: RateDeliveryInput,
    { facts, config }: Linked,
  ): Outcome<Rating> {
    const { repository, ids, clock } = this.deps;
    const rating = rate(
      {
        id: ids.next<'Rating'>(),
        target: 'delivery',
        score: input.score,
        tags: input.tags,
        ...(input.comment === undefined ? {} : { comment: input.comment }),
      },
      facts,
      config.settings,
      clock.now(),
    );
    if (!(await repository.insertRating(context.market, rating))) return err(ALREADY_RATED);
    return ok(rating);
  }
}

export interface ReportProblemInput {
  readonly token: string;
  readonly type: string;
  readonly comment?: string | null;
}

/** The recipient reports a problem (for a person; incidents may open one from the event). */
export class ReportDeliveryProblem extends UseCase<
  ReportProblemInput,
  { readonly id: string; readonly type: RecipientProblemType },
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.report-delivery-problem',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ReportProblemInput,
  ): Outcome<{ readonly id: string; readonly type: RecipientProblemType }> {
    return recipientWrite(this.deps, context, input, (found) => this.write(context, input, found));
  }

  private async write(
    context: CallContext,
    input: ReportProblemInput,
    { facts, config }: Linked,
  ): Outcome<{ readonly id: string; readonly type: RecipientProblemType }> {
    const { market } = context;
    const { repository, outbox, ids, clock } = this.deps;
    const before = await repository.problemsOf(market, facts.deliveryId);
    const problem = reportProblem(
      {
        id: ids.next<'Problem'>(),
        type: input.type,
        ...(input.comment === undefined ? {} : { comment: input.comment }),
      },
      before.length,
      facts,
      config.settings,
      clock.now(),
    );
    await repository.insertProblem(market, problem);
    await outbox.append(context, [problemReportedEvent(problem)]);
    return ok({ id: problem.id, type: problem.type });
  }
}

/** A tip for the courier: a payment page of the gateway (handoff 105), all of it to the courier. */
export class StartTip extends UseCase<
  { readonly token: string; readonly amount: number },
  { readonly checkoutUrl: string },
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.start-tip',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly token: string; readonly amount: number },
  ): Outcome<{ readonly checkoutUrl: string }> {
    const { deps } = this;
    const { market } = context;
    const found = await linked(deps, context, input.token);
    if (found === undefined) return err(LINK_UNAVAILABLE);
    if (!deps.tips.available(market.marketId)) return err(TIP_UNAVAILABLE);
    const made = await deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const tip = newTip(
          { id: deps.ids.next<'Tip'>(), amount: input.amount },
          found.facts,
          found.config.settings,
          deps.clock.now(),
        );
        if (!(await deps.repository.insertTip(market, tip))) return err(TIP_TAKEN);
        return ok(tip);
      }),
    );
    if (!made.ok) return made;
    const tip = made.value;
    const checkout = await deps.tips.start(context, tip);
    // A refused payment page frees the delivery for another try.
    const settled: Tip =
      checkout === undefined
        ? { ...tip, status: 'failed', version: tip.version + 1 }
        : {
            ...tip,
            provider: checkout.provider,
            providerRef: checkout.providerRef.slice(0, 200),
            version: tip.version + 1,
          };
    await deps.unitOfWork.run(market, async () =>
      ok(await deps.repository.updateTip(market, settled, tip.version)),
    );
    if (checkout === undefined) return err(TIP_UNAVAILABLE);
    return ok({ checkoutUrl: checkout.url });
  }
}

/** The proof photo of a delivered delivery, while the Market shows it. */
export class ViewRecipientProofPhoto extends UseCase<
  { readonly token: string },
  PhotoBytes,
  FeedbackFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'feedback.view-recipient-proof-photo',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FeedbackDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly token: string },
  ): Outcome<PhotoBytes> {
    const { deps } = this;
    const found = await linked(deps, context, input.token);
    if (found === undefined) return err(LINK_UNAVAILABLE);
    if (!proofPhotoOpen(found.facts, found.config.settings, deps.clock.now())) {
      return err(PHOTO_NOT_FOUND);
    }
    const photo = await deps.deliveries.proofPhoto(context.market, found.facts.deliveryId);
    if (photo === 'unavailable') return err(STORAGE_UNAVAILABLE);
    return photo === undefined ? err(PHOTO_NOT_FOUND) : ok(photo);
  }
}

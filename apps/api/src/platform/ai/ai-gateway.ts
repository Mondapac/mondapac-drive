import { Inject, Injectable, Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { ActorContext, CallContext, Clock } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import type { CapabilitySpec } from './capability';
import { CapabilityRegistry } from './capability-registry';
import { ROUTE_KINDS, type ModelTokenPrice, type RouteKind } from './catalogue/route-catalogue';
import {
  AI_GATEWAY_CONTROLS,
  type AiGatewayControls,
  type AiMarketControls,
} from './gateway-controls';
import { ModelGateway } from './model-gateway';
import {
  countableText,
  type ModelRequest,
  type ModelTurn,
  type ModelUsage,
} from './model-provider';
import { maskRequest } from './personal-data-masker';
import { AiRouter, planPrice, type PlannedRoute, type RouteProblem } from './routing/ai-router';
import { AiUsage, RESERVATION_GRACE, type SpendSummary } from './usage/ai-usage';
import type { CallOutcome } from './usage/ai-usage-store';

/** Why a capability is off for a call. */
export type GatewayOffReason =
  /** `AI_KILL_SWITCH` is set on the server. */
  | 'kill-switch'
  /** The Market's AI emergency stop (Settings > AI). */
  | 'emergency-stop'
  /** Unknown capability, wrong caller, its switch is off, or the settings cannot be read. */
  | 'off'
  /** No usable model route: no model chosen, no recorded data terms, region, key or retired. */
  | 'no-route'
  /** A cap of the call cannot take the most one call can cost (a cap of 0 included). */
  | 'over-budget';

export type GatewayStatus =
  { readonly on: true } | { readonly on: false; readonly reason: GatewayOffReason };

export interface GatewayRoute {
  readonly provider: string;
  /** The exact model version id the answer came from. */
  readonly model: string;
  readonly route: string;
  /** 1 for the first try; more when the plan moved to a fallback route. */
  readonly attempt: number;
}

export type GatewayRun =
  | {
      readonly ok: true;
      readonly turn: ModelTurn;
      readonly route: GatewayRoute;
      /** What the run cost, in US micro-dollars, every attempt counted. */
      readonly costMicroUsd: number;
    }
  | {
      readonly ok: false;
      readonly reason: 'off' | 'over-budget' | 'rate-limited' | 'unavailable' | 'timeout';
      readonly costMicroUsd: number;
    };

/** A fallback needs at least this long left of the run's timeout; with less, none is tried. */
export const MIN_ATTEMPT_MS = 250;
/** With a fallback left, an attempt may take this share of the time left. */
export const ATTEMPT_SHARE_WITH_FALLBACK = 2 / 3;

/** US micro-dollars at a price per token in pico-dollars; rounded up. */
export function costMicroUsd(usage: ModelUsage, price: ModelTokenPrice): number {
  const pico = usage.inputTokens * price.inputPicoUsd + usage.outputTokens * price.outputPicoUsd;
  return Math.ceil(pico / 1_000_000);
}

/**
 * The usage counted for a call cut at its timeout: every character of the request as a token
 * (more than any tokenizer counts) and the whole output allowance.
 */
export function timeoutUsageOf(request: ModelRequest): ModelUsage {
  return { inputTokens: countableText(request), outputTokens: request.maxOutputTokens };
}

/** The input tokens a request is taken to have for `maxInputTokens`: two characters a token. */
export function estimatedInputTokens(request: ModelRequest): number {
  return Math.ceil(countableText(request) / 2);
}

/** The most one call of the capability can cost at the plan's price (0 without a route). */
function largestCallOf(spec: CapabilitySpec, price: ModelTokenPrice | null): number {
  return price === null
    ? 0
    : costMicroUsd(
        { inputTokens: 2 * spec.maxInputTokens, outputTokens: spec.maxOutputTokens },
        price,
      );
}

/** An acting-as session never reaches a model. */
function isActingAs(actor: ActorContext): boolean {
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
}

function inAudience(spec: CapabilitySpec, actor: ActorContext): boolean {
  switch (spec.audience) {
    case 'system':
      return actor.kind === 'system';
    case 'admin':
      return actor.kind === 'authenticated' && actor.population === 'admin';
  }
}

/** What the panel's Settings > AI page shows about the server side (never a key). */
export interface GatewaySetup {
  readonly killSwitch: boolean;
  readonly keys: Readonly<Record<RouteKind, boolean>>;
  readonly families: readonly string[];
}

/** One catalogue route as Settings > AI shows it (package 85): where it processes, and if usable. */
export interface GatewayRouteView {
  readonly id: string;
  readonly provider: string;
  readonly route: RouteKind;
  readonly family: string;
  readonly model: string;
  /** Where the data is processed, in words (the catalogue's `location`). */
  readonly location: string;
  /** Processed in one of the Market's regions; false: outside them (or not pinned). */
  readonly inMarketRegion: boolean;
  /** Why it cannot be called in the Market now (null: it can). */
  readonly problem: RouteProblem | null;
}

/** The Settings > AI page's read: setup, each model's readiness, each capability, the spend. */
export interface GatewayOverview extends GatewaySetup {
  /** Each catalogue family and why it cannot be called in the Market now (null: it can). */
  readonly models: readonly { readonly family: string; readonly problem: RouteProblem | null }[];
  /** Every catalogue route with its location and readiness in the Market. */
  readonly routes: readonly GatewayRouteView[];
  readonly capabilities: readonly {
    readonly id: string;
    readonly dataCategories: readonly string[];
    readonly status: GatewayStatus;
  }[];
  readonly spend: SpendSummary;
}

/**
 * The AI Gateway's one entry point for modules (lite copy of the marketplace's; Drive ADR-0002).
 * A module names a registered capability; the gateway evaluates, in order, the capability
 * (unknown is off), the caller's audience and acting-as state, the kill switch, the Market's
 * emergency stop and the capability's switch (Settings > AI), and the route. `run` then masks the
 * request, refuses one over the capability's input cap, reserves the most the call can cost on
 * the capability's day and the Market's day and month, calls the model and settles the
 * reservation once with the real cost, writing the call's usage row (no text). A timeout, a
 * server error, no answer or a rate limit moves to the next route, each attempt with a reservation
 * of its own. Any error is off (R8): the page then works as it does without AI. Only files on the
 * boundary allow-list import it; it is never called inside a UnitOfWork. Never throws.
 */
@Injectable()
export class AiGateway {
  readonly #logger = new Logger('AiGateway');

  constructor(
    private readonly models: ModelGateway,
    private readonly registry: CapabilityRegistry,
    private readonly usage: AiUsage,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly router: AiRouter,
    @Inject(AI_GATEWAY_CONTROLS) private readonly controls: AiGatewayControls,
  ) {}

  /** Whether the capability may be offered to this caller now. Never throws. */
  async status(capability: string, context: CallContext): Promise<GatewayStatus> {
    try {
      const evaluation = this.#evaluate(capability, context);
      if (!evaluation.status.on) return evaluation.status;
      const spec = this.registry.get(capability)!;
      const largest = largestCallOf(spec, planPrice(evaluation.plan));
      if (await this.usage.overBudget(context.market, spec.id, evaluation.controls.caps, largest)) {
        return { on: false, reason: 'over-budget' };
      }
      return evaluation.status;
    } catch {
      return { on: false, reason: 'off' };
    }
  }

  /** One model call for the capability. Never throws. */
  async run(capability: string, context: CallContext, request: ModelRequest): Promise<GatewayRun> {
    let evaluation: ReturnType<AiGateway['evaluateForRun']>;
    try {
      evaluation = this.evaluateForRun(capability, context);
      if (evaluation === null) return { ok: false, reason: 'off', costMicroUsd: 0 };
    } catch {
      return { ok: false, reason: 'off', costMicroUsd: 0 };
    }
    let result: GatewayRun;
    try {
      result = await this.#call(evaluation.spec, context, request, evaluation);
    } catch {
      this.#logger.warn({ msg: 'ai.run.failed', capability, failure: 'error' });
      result = { ok: false, reason: 'unavailable', costMicroUsd: 0 };
    }
    // Who asked, what it cost and how it ended (Hassan 84 L3): never the text.
    const { actor } = context;
    this.#logger.log({
      msg: 'ai.run',
      capability,
      marketId: context.market.marketId,
      accountId: actor.kind === 'authenticated' ? actor.accountId : null,
      outcome: result.ok ? 'ok' : result.reason,
      costMicroUsd: result.costMicroUsd,
    });
    return result;
  }

  /** The kill switch, which route keys are set, and the catalogue's families. */
  setup(): GatewaySetup {
    return {
      killSwitch: this.models.killSwitchSet(),
      keys: Object.fromEntries(
        ROUTE_KINDS.map((route) => [route, this.models.routeKeyConfigured(route)]),
      ) as Record<RouteKind, boolean>,
      families: this.router.families(),
    };
  }

  /**
   * What an admin sees on Settings > AI: the setup, each model family's readiness in the Market,
   * each registered capability's status for this caller, and what is spent today and this month.
   * Reads in read-only units of its own; throws when the settings or the budget cannot be read.
   */
  async overview(context: CallContext): Promise<GatewayOverview> {
    const controls = this.controls.read(context);
    const ids = this.registry.ids();
    const capabilities = [];
    for (const id of ids) {
      capabilities.push({
        id,
        dataCategories: this.registry.get(id)!.dataCategories,
        status: await this.status(id, context),
      });
    }
    return {
      ...this.setup(),
      models: this.router
        .families()
        .map((family) => ({ family, problem: this.router.familyProblem(family, controls) })),
      routes: this.router.rows().map((row) => ({
        id: row.id,
        provider: row.provider,
        route: row.route,
        family: row.family,
        model: row.model,
        location: row.location,
        inMarketRegion: this.router.inMarketRegion(row, controls),
        problem: this.router.rowProblem(row, controls),
      })),
      capabilities,
      spend: await this.usage.spend(context.market, ids),
    };
  }

  private evaluateForRun(capability: string, context: CallContext) {
    const evaluation = this.#evaluate(capability, context);
    if (!evaluation.status.on) return null;
    return { ...evaluation, spec: this.registry.get(capability)! };
  }

  async #call(
    spec: CapabilitySpec,
    context: CallContext,
    request: ModelRequest,
    evaluation: { readonly controls: AiMarketControls; readonly plan: readonly PlannedRoute[] },
  ): Promise<GatewayRun> {
    const { market } = context;
    const { marketId } = market;
    const { caps } = evaluation.controls;
    const plan = evaluation.plan;
    const fail = (failure: string, reason: 'off' | 'over-budget'): GatewayRun => {
      this.#logger.warn({ msg: 'ai.run.failed', capability: spec.id, marketId, failure });
      return { ok: false, reason, costMicroUsd: 0 };
    };

    const sent = maskRequest({
      ...request,
      maxOutputTokens: Math.max(1, Math.min(request.maxOutputTokens, spec.maxOutputTokens)),
    });
    if (estimatedInputTokens(sent) > spec.maxInputTokens) return fail('input-too-large', 'off');
    const price = planPrice(plan);
    if (price === null) return fail('no-route', 'off');
    // The most one attempt can cost, at the dearest route of the plan, held before each attempt.
    const estimate = costMicroUsd(timeoutUsageOf(sent), price);
    try {
      if (await this.usage.overBudget(market, spec.id, caps, estimate)) {
        return fail('over-budget', 'over-budget');
      }
    } catch {
      return fail('budget-unavailable', 'off');
    }

    const timeoutMs = spec.timeoutMs;
    const deadline = performance.now() + timeoutMs;
    const breaker = this.router.breaker;
    let attempt = 0;
    let spent = 0;
    let failure: 'timeout' | 'unavailable' | 'rate-limited' = 'unavailable';
    for (const [index, { row, price: rowPrice }] of plan.entries()) {
      if (!breaker.ready(marketId, row.id) || !this.models.callable(row.route)) continue;
      const remaining = Math.floor(deadline - performance.now());
      if (attempt > 0 && remaining < MIN_ATTEMPT_MS) break;
      const share = Math.floor(remaining * ATTEMPT_SHARE_WITH_FALLBACK);
      const fallbackBehind = plan
        .slice(index + 1)
        .some((next) => breaker.ready(marketId, next.row.id));
      const attemptMs = fallbackBehind && share >= MIN_ATTEMPT_MS ? share : Math.max(1, remaining);
      attempt += 1;

      let reservation;
      try {
        reservation = await this.usage.reserve(
          market,
          spec.id,
          caps,
          estimate,
          Temporal.Duration.from({ milliseconds: attemptMs }).add(RESERVATION_GRACE),
        );
      } catch {
        if (attempt === 1) return fail('budget-unavailable', 'off');
        break;
      }
      if (reservation === 'over-budget') {
        if (attempt === 1) return fail('over-budget', 'over-budget');
        break;
      }

      if (!this.router.inMarketRegion(row, evaluation.controls)) {
        // Processed outside the Market's regions, as an admin allowed (ADR-0003; Hassan 85 M1).
        this.#logger.log({
          msg: 'ai.route.outside-region',
          capability: spec.id,
          marketId,
          route: row.id,
        });
      }
      const occurredAt = this.clock.now();
      const started = performance.now();
      const result = breaker.allow(marketId, row.id)
        ? await this.models.complete(row, sent, attemptMs)
        : ({ ok: false, failure: 'not-configured' } as const);
      const latencyMs = Math.max(0, Math.round(performance.now() - started));
      if (!result.ok && result.failure === 'not-configured') {
        await this.usage.settle(market, reservation, null);
        attempt -= 1;
        continue;
      }
      const used = result.ok
        ? result.turn.usage
        : result.failure === 'timeout'
          ? timeoutUsageOf(sent)
          : { inputTokens: 0, outputTokens: 0 };
      // A cut call may still be billed in full: count the most it can cost.
      const cost = costMicroUsd(used, rowPrice);
      spent += cost;
      const outcome: CallOutcome = result.ok ? 'ok' : result.failure;
      await this.usage.settle(market, reservation, {
        occurredAt,
        provider: row.provider,
        model: row.model,
        attempt,
        inputTokens: used.inputTokens,
        outputTokens: used.outputTokens,
        costMicroUsd: cost,
        latencyMs,
        outcome,
      });
      if (result.ok) {
        breaker.succeeded(marketId, row.id);
        return {
          ok: true,
          turn: result.turn,
          route: { provider: row.provider, model: row.model, route: row.route, attempt },
          costMicroUsd: spent,
        };
      }
      if (result.failure === 'rejected') {
        this.#logger.warn({
          msg: 'ai.run.failed',
          capability: spec.id,
          marketId,
          failure: 'rejected',
        });
        return { ok: false, reason: 'unavailable', costMicroUsd: spent };
      }
      failure = result.failure;
      if (result.failure !== 'timeout' && breaker.failed(marketId, row.id)) {
        this.#logger.warn({ msg: 'ai.route.set-aside', marketId, route: row.id });
      }
    }
    this.#logger.warn({
      msg: 'ai.run.failed',
      capability: spec.id,
      marketId,
      failure: attempt === 0 ? 'no-route-now' : failure,
      attempts: attempt,
    });
    return { ok: false, reason: failure, costMicroUsd: spent };
  }

  /**
   * The switches (kill switch, emergency stop, the capability's switch), the Market's settings and
   * the route, in order. Throws when the settings cannot be read (the callers answer off).
   */
  #evaluate(
    capability: string,
    context: CallContext,
  ): {
    readonly status: GatewayStatus;
    readonly controls: AiMarketControls;
    readonly plan: readonly PlannedRoute[];
  } {
    const off = (reason: GatewayOffReason) => ({
      status: { on: false, reason } as const,
      controls: CLOSED,
      plan: [],
    });
    const spec = this.registry.get(capability);
    if (spec === undefined) return off('off');
    const { actor } = context;
    if (isActingAs(actor) || !inAudience(spec, actor)) return off('off');
    if (this.models.killSwitchSet()) return off('kill-switch');
    const controls = this.controls.read(context);
    if (controls.stopped) return off('emergency-stop');
    if (!Object.hasOwn(controls.capabilities, spec.id) || controls.capabilities[spec.id] !== true) {
      return off('off');
    }
    const plan = this.router.plan(spec, controls);
    if (plan.length === 0) return off('no-route');
    return { status: { on: true }, controls, plan };
  }
}

/** What an "off" evaluation carries: stopped, nothing allowed (never used to call). */
const CLOSED: AiMarketControls = Object.freeze({
  stopped: true,
  capabilities: Object.freeze({}),
  caps: Object.freeze({ marketDay: 0, marketMonth: 0, capabilityDay: Object.freeze({}) }),
  models: Object.freeze({}),
  routes: Object.freeze({}),
  residency: Object.freeze({
    dataResidency: 'in-market-region' as const,
    regions: [],
    outsideRegion: [],
  }),
});

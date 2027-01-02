import { err, ok, parseId, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CASE_DECIDE, CASE_VIEW, FLEET_COURIER_DECIDE } from '../../contracts/permissions';
import { caseDecidedAudit, caseViewedAudit } from '../../domain/audit-actions';
import {
  decide,
  isDecision,
  reasonOf,
  type Decision,
  type IntegrityCase,
  type Signal,
} from '../../domain/case';
import { IntegrityDomainError } from '../../domain/errors';
import type { SignalKind } from '../../domain/signals';
import { adminOf } from '../callers';
import type { IntegrityDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  CASE_NOT_FOUND,
  refusingBrokenRules,
  type IntegrityFailure,
} from '../failure';

// The review queue (handoff 99), for admins: open cases by score, a case with its evidence, a
// person's decision, and the shadow signals for tuning the switches. Only a person decides.

/** Most cases one list answers. */
export const MAX_CASES = 200;
/** Most signals a case answers. */
export const MAX_CASE_SIGNALS = 200;
/** Most shadow signals one read answers. */
export const MAX_SHADOW = 200;

export interface CaseRow {
  readonly found: IntegrityCase;
  /** At or above the Market's `highScore`. */
  readonly high: boolean;
}

export interface CaseListInput {
  readonly status: 'open' | 'decided';
  readonly limit?: number;
}

/** The queue: open cases by score, or decided ones newest first. Rule `[integrity.case.view]`. */
export class ListCases extends UseCase<CaseListInput, CaseRow[], IntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.list-cases',
    rule: { kind: 'permissions', allOf: [CASE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CaseListInput,
  ): Promise<Result<CaseRow[], IntegrityFailure>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { market } = context;
    const { highScore } = this.deps.settings.get(market.marketId);
    const limit = Math.min(Math.max(input.limit ?? 100, 1), MAX_CASES);
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const cases = await this.deps.store.listCases(market, { status: input.status, limit });
        return ok(cases.map((found) => ({ found, high: found.score >= highScore })));
      },
      { readOnly: true },
    );
  }
}

export interface CaseDetail extends CaseRow {
  readonly signals: readonly Signal[];
}

/**
 * One case with its signals and their evidence. Opening the evidence is audited (it is derived
 * from live location and device data). Rule `[integrity.case.view]`.
 */
export class GetCase extends UseCase<{ readonly caseId: string }, CaseDetail, IntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.get-case',
    rule: { kind: 'permissions', allOf: [CASE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly caseId: string },
  ): Promise<Result<CaseDetail, IntegrityFailure>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const id = parseId<'IntegrityCase'>(input.caseId);
    if (!id.ok) return err(CASE_NOT_FOUND);
    const { market } = context;
    const deps = this.deps;
    const { highScore } = deps.settings.get(market.marketId);
    return deps.unitOfWork.run<CaseDetail, IntegrityFailure>(market, async () => {
      const found = await deps.store.findCase(market, id.value);
      if (found === undefined) return err(CASE_NOT_FOUND);
      const signals = await deps.store.signalsOfCase(market, found.id, MAX_CASE_SIGNALS);
      await deps.audit.record(
        context,
        caseViewedAudit.entry(found.id, { after: { signalCount: signals.length } }),
      );
      return ok({ found, high: found.score >= highScore, signals });
    });
  }
}

export interface DecideInput {
  readonly caseId: string;
  readonly decision: string;
  readonly reason: unknown;
}

/**
 * Records a reviewer's decision on an open case, audited. Shared by {@link DecideCase} and
 * {@link DecideSuspension}, which differ only in who may call them.
 */
function decideOne(
  deps: IntegrityDependencies,
  context: CallContext,
  input: DecideInput,
  suspension: boolean,
): Promise<Result<CaseRow, IntegrityFailure>> {
  const admin = adminOf(context);
  if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
  const id = parseId<'IntegrityCase'>(input.caseId);
  if (!id.ok) return Promise.resolve(err(CASE_NOT_FOUND));
  const { market } = context;
  return refusingBrokenRules(async () => {
    if (!isDecision(input.decision) || (input.decision === 'suspend') !== suspension) {
      throw new IntegrityDomainError('validation.failed', 'decision is not known');
    }
    const decision: Decision = input.decision;
    const reason = reasonOf(input.reason);
    const settings = deps.settings.get(market.marketId);
    return deps.unitOfWork.run<CaseRow, IntegrityFailure>(market, async () => {
      const found = await deps.store.findCase(market, id.value);
      if (found === undefined) return err(CASE_NOT_FOUND);
      const decided = decide(found, {
        decision,
        reason,
        by: admin,
        at: deps.clock.now(),
        photoProofDays: settings.photoProofDays,
      });
      await deps.store.saveCase(market, decided, found.version);
      await deps.audit.record(
        context,
        caseDecidedAudit.entry(found.id, {
          after: {
            decision,
            score: decided.score,
            signalCount: decided.signalCount,
            photoProofUntil: decided.photoProofUntil,
          },
        }),
      );
      return ok({ found: decided, high: decided.score >= settings.highScore });
    });
  });
}

/**
 * A reviewer decides an open case: warn, require photo proof (for the Market's
 * `photoProofDays`) or dismiss, always with a reason. Audited. A warning's message is fleet's own
 * audited action, which the panel takes in the same step; `require-photo` makes delivery refuse
 * the courier's PIN. Rule `[integrity.case.decide]`. Suspend is {@link DecideSuspension}.
 */
export class DecideCase extends UseCase<DecideInput, CaseRow, IntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.decide-case',
    rule: { kind: 'permissions', allOf: [CASE_DECIDE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DecideInput,
  ): Promise<Result<CaseRow, IntegrityFailure>> {
    return decideOne(this.deps, context, input, false);
  }
}

/**
 * A `suspend` decision: only a reviewer who may also suspend couriers in fleet records it, so the
 * case never says "suspended" for a courier nobody could suspend (Hassan M2). The panel suspends
 * through fleet first, then records this. Rule `[integrity.case.decide, fleet.courier.decide]`.
 */
export class DecideSuspension extends UseCase<DecideInput, CaseRow, IntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.decide-suspension',
    rule: { kind: 'permissions', allOf: [CASE_DECIDE.key, FLEET_COURIER_DECIDE] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DecideInput,
  ): Promise<Result<CaseRow, IntegrityFailure>> {
    return decideOne(this.deps, context, input, true);
  }
}

export interface ShadowView {
  readonly days: number;
  readonly counts: readonly {
    readonly kind: SignalKind;
    readonly mode: 'shadow' | 'on';
    readonly count: number;
  }[];
  readonly signals: readonly Signal[];
}

/**
 * The last `days` (1 to 30) of signals for tuning: counts by kind of live and shadow signals,
 * and the newest shadow signals. Rule `[integrity.case.view]`.
 */
export class ShadowSignals extends UseCase<
  { readonly days: number },
  ShadowView,
  IntegrityFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.shadow-signals',
    rule: { kind: 'permissions', allOf: [CASE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly days: number },
  ): Promise<Result<ShadowView, IntegrityFailure>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const days = Math.min(Math.max(Math.trunc(input.days) || 7, 1), 30);
    const { market } = context;
    const deps = this.deps;
    const since = deps.clock.now().subtract({ hours: 24 * days });
    return deps.unitOfWork.run(
      market,
      async () =>
        ok({
          days,
          counts: await deps.store.signalCounts(market, since),
          signals: await deps.store.shadowSignals(market, since, MAX_SHADOW),
        }),
      { readOnly: true },
    );
  }
}

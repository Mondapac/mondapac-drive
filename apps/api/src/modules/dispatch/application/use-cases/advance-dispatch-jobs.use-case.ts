import { err, ok, type CallContext, type Clock, type Result } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isSystem } from '../callers';
import { accessDenied, type DispatchFailure } from '../failure';
import type { JobAdvancer } from '../job-advancer';
import { automationResumedAudit } from '../../domain/audit-actions';
import { effectiveMode } from '../../domain/smart-dispatch';
import type {
  DispatchJobRepository,
  DispatchPauseRepository,
  DispatchSettingsProvider,
} from '../ports';

/** The most jobs one sweep advances for a Market; the rest wait for the next tick. */
export const SWEEP_BATCH = 100;

export interface AdvanceDispatchJobsDependencies {
  readonly jobs: DispatchJobRepository;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly advancer: JobAdvancer;
  readonly settings: DispatchSettingsProvider;
  readonly pauses: DispatchPauseRepository;
  readonly audit: AuditWriter;
}

/** The most lapsed pauses one sweep ends; the rest end at the next tick. */
export const LAPSED_PAUSES_BATCH = 50;

/**
 * The sweep (run by the `dispatch.advance-jobs` job): first, pauses whose resume time has come
 * are ended and audited as the system, like a dispatcher's resume (Hassan L5); then every open
 * job whose next action is due is advanced in its own unit. Offer timeouts run here, never on a
 * timer in the domain. Safe to run twice and concurrently: a pause is ended (and audited) once,
 * and a job changed meanwhile is skipped as stale. Rule `system`.
 */
export class AdvanceDispatchJobs extends UseCase<
  Record<string, never>,
  { readonly advanced: number },
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.advance-dispatch-jobs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdvanceDispatchJobsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly advanced: number }, DispatchFailure>> {
    if (!isSystem(context)) return err(accessDenied());
    const { jobs, unitOfWork, clock, advancer, settings, pauses, audit } = this.deps;
    const { market } = context;
    const rules = settings.get(market.marketId);
    const now = clock.now();
    // A pause that ended by its resume time gets the same record as one a dispatcher ended. A
    // pause counts as ended from that time whether or not this has run (`pauses.active`).
    await unitOfWork.run(market, async () => {
      for (const pause of await pauses.lapsed(market, now, LAPSED_PAUSES_BATCH)) {
        if (await pauses.end(market, pause.id, 'system', pause.resumeAt ?? now)) {
          await audit.record(
            context,
            automationResumedAudit.entry(pause.id, {
              before: { scope: pause.serviceAreaCode === null ? 'market' : 'area' },
            }),
          );
        }
      }
      return ok(undefined);
    });
    // Parked jobs (manual, assisted, paused) wait for a dispatcher. Those of an area that is
    // automatic again are resumed; those of an assisted area without a suggestion get one. The
    // others are not read at all, so they cost no write (Hassan M3).
    const due = await unitOfWork.run(
      market,
      async () => {
        const active = await pauses.active(market, now);
        const resume: string[] = [];
        const suggest: string[] = [];
        for (const area of await jobs.parkedAreas(market)) {
          const { mode } = effectiveMode({
            marketMode: rules.mode,
            smart: rules.smart,
            serviceAreaCode: area,
            now,
            timeZone: rules.timeZone,
            pauses: active,
          });
          if (mode === 'automatic') resume.push(area);
          if (mode === 'assisted') suggest.push(area);
        }
        const ids = [
          ...(await jobs.findDue(market, now, SWEEP_BATCH, {
            coldFirst: rules.smart.coldChain.priority,
          })),
          ...(resume.length + suggest.length > 0
            ? await jobs.findParked(market, SWEEP_BATCH, { resume, suggest })
            : []),
        ];
        return ok({ ids, active });
      },
      { readOnly: true },
    );
    let advanced = 0;
    if (!due.ok) return ok({ advanced });
    for (const id of due.value.ids) {
      const outcome = await advancer.advance(context, id, { pauses: due.value.active });
      if (outcome === 'advanced') advanced += 1;
    }
    return ok({ advanced });
  }
}

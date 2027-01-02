import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isSystem } from '../callers';
import type { IntegrityDependencies } from '../dependencies';
import { ACCESS_DENIED, type IntegrityFailure } from '../failure';
import type { PurgeCounts } from '../ports';

/** Rows of each kind one unit deletes. */
export const PURGE_BATCH = 1000;
/** Units one run may use per Market; the next run continues. */
export const MAX_PURGE_BATCHES = 50;

/**
 * The retention job's use case: deletes signals and observations older than the Market's
 * `retentionDays`, and decided cases decided before then (with their signals), in bounded
 * batches of one unit each. Open cases stay until a person decides them. Rule `system`.
 */
export class PurgeIntegrityData extends UseCase<
  Record<string, never>,
  PurgeCounts,
  IntegrityFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.purge-expired',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<PurgeCounts, IntegrityFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { store, settings, unitOfWork, clock } = this.deps;
    const before = clock
      .now()
      .subtract({ hours: 24 * settings.get(market.marketId).retentionDays });
    const total = { signals: 0, observations: 0, cases: 0 };
    for (let batch = 0; batch < MAX_PURGE_BATCHES; batch += 1) {
      const done = await unitOfWork.run(market, async () =>
        ok(await store.purge(market, before, PURGE_BATCH)),
      );
      if (!done.ok) break;
      total.signals += done.value.signals;
      total.observations += done.value.observations;
      total.cases += done.value.cases;
      if (Math.max(done.value.signals, done.value.observations, done.value.cases) < PURGE_BATCH) {
        break;
      }
    }
    return ok(total);
  }
}

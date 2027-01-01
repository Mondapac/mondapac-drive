import { Logger } from '@nestjs/common';
import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { learnedPin } from '../../domain/pin';
import type { PlacesSettings } from '../../domain/settings';
import { ACCESS_DENIED, type PlacesFailure } from '../failure';
import type { PurgeCounts } from '../ports';
import { isSystem, type PlacesDependencies } from '../places';

/** Rows of each kind per unit, and units per run. */
export const PURGE_BATCH = 500;
const MAX_BATCHES = 40;

/**
 * Removes notes, pin samples, arrivals and history older than the Market's `places.notes.retentionDays`,
 * and dwell rows left behind (a day). Rule `system`, a daily job.
 */
export type Purged = Omit<PurgeCounts, 'samplePlaceIds'>;

export class PurgePlaceData extends UseCase<Record<string, never>, Purged, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.purge',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PurgePlaceData');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<Purged, PlacesFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const { retentionDays } = settings.notes;
    const now = this.deps.clock.now();
    const cutoffs = {
      retention: now.subtract({ hours: retentionDays * 24 }),
      presence: now.subtract({ hours: 24 }),
    };
    const total = { notes: 0, samples: 0, arrivals: 0, presence: 0, revisions: 0 };
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const done = await this.deps.unitOfWork.run(market, async () => {
        const counts = await this.deps.places.purge(market, cutoffs, PURGE_BATCH);
        for (const id of counts.samplePlaceIds) await this.recompute(context, id, settings);
        return ok(counts);
      });
      if (!done.ok) return err(ACCESS_DENIED);
      const { notes, samples, arrivals, presence, revisions } = done.value;
      const counts = { notes, samples, arrivals, presence, revisions };
      for (const kind of Object.keys(total) as (keyof typeof total)[]) total[kind] += counts[kind];
      if (Object.values(counts).every((count) => count < PURGE_BATCH)) break;
    }
    this.#logger.log({
      msg: 'places.purged',
      ...total,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(total);
  }

  /** The pin of a place from the samples it still has; none left clears it. */
  private async recompute(
    context: CallContext,
    placeId: Id<'Place'>,
    settings: PlacesSettings,
  ): Promise<void> {
    const { market } = context;
    const place = await this.deps.places.findById(market, placeId);
    if (place === undefined) return;
    const samples = await this.deps.places.samplesOf(market, placeId);
    const { pin, sampleCount } =
      samples.length === 0
        ? { pin: null, sampleCount: 0 }
        : learnedPin(samples, place.anchor, settings.learnedPin);
    await this.deps.places.save(market, {
      ...place,
      pin,
      sampleCount,
      updatedAt: this.deps.clock.now(),
      version: place.version + 1,
    });
  }
}

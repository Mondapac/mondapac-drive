import { Logger } from '@nestjs/common';
import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { sweepStep, type Arrival } from '../../domain/arrival';
import { metresBetween } from '../../domain/distance';
import { dwelling, isPresent } from '../../domain/geofence';
import type { PlacesSettings } from '../../domain/settings';
import { ACCESS_DENIED, type PlacesFailure } from '../failure';
import type { CourierTracking, PresenceRow, PresentCourier } from '../ports';
import { isSystem, pinInUse, placeOfStop, type PlacesDependencies } from '../places';

/** The most dwell rows one run reads. */
const PRESENCE_LIMIT = 5000;

export interface SweepDependencies extends PlacesDependencies {
  readonly tracking: CourierTracking;
}

export interface SweepResult {
  readonly detected: number;
  readonly applied: number;
  readonly failed: number;
}

const keyOf = (row: { readonly deliveryId: string; readonly stop: string }): string =>
  `${row.deliveryId}:${row.stop}`;

/**
 * Geofence arrival (package 94), run every few seconds by a job: for each running delivery whose
 * courier is at the stop, counts the dwell; once long enough, `shadow` records the detection and
 * `on` also records the arrival on the delivery. A manual arrival always wins; nothing is ever
 * taken from a courier. Rule `system`. Positions are not logged.
 */
export class SweepArrivals extends UseCase<Record<string, never>, SweepResult, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.sweep-arrivals',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SweepArrivals');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SweepDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<SweepResult, PlacesFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const mode = settings.autoArrival.mode;
    const totals = { detected: 0, applied: 0, failed: 0 };
    if (mode === 'off') return ok(totals);
    const present = await this.deps.tracking.presence(context);
    const rows = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.places.presences(market, PRESENCE_LIMIT)),
      { readOnly: true },
    );
    if (!rows.ok) return err(ACCESS_DENIED);
    const stale = new Map(rows.value.map((row) => [keyOf(row), row]));
    for (const courier of present) {
      const previous = stale.get(keyOf(courier));
      stale.delete(keyOf(courier));
      try {
        await this.look(context, courier, previous, settings, mode, totals);
      } catch (error) {
        // One delivery's failure does not stop the others; the next run tries again.
        totals.failed += 1;
        this.#logger.warn({
          msg: 'places.arrival-sweep.failed',
          deliveryId: courier.deliveryId,
          marketId: market.marketId,
          correlationId: context.correlationId,
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
    for (const row of stale.values()) await this.forget(context, row);
    return ok(totals);
  }

  private async forget(
    context: CallContext,
    row: Pick<PresenceRow, 'deliveryId' | 'stop'>,
  ): Promise<void> {
    await this.deps.unitOfWork.run(context.market, async () => {
      await this.deps.places.deletePresence(context.market, row.deliveryId, row.stop);
      return ok(undefined);
    });
  }

  private async look(
    context: CallContext,
    courier: PresentCourier,
    previous: PresenceRow | undefined,
    settings: PlacesSettings,
    mode: 'shadow' | 'on',
    totals: { detected: number; applied: number },
  ): Promise<void> {
    const { market } = context;
    const { radiusMetres, maxAccuracyMetres } = settings.autoArrival;
    const leave = async () => {
      if (previous !== undefined) await this.forget(context, previous);
    };
    // Cheap test first: no learned pin is farther than maxShiftMetres from the booked point.
    const reach =
      radiusMetres + (settings.learnedPin.enabled ? settings.learnedPin.maxShiftMetres : 0);
    if (
      courier.position.accuracyMetres > maxAccuracyMetres ||
      metresBetween(courier.position.point, courier.stopPoint) > reach
    ) {
      return leave();
    }
    const known = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok(
          await this.deps.places.findArrival(
            market,
            courier.deliveryId,
            courier.stop,
            courier.courierId,
          ),
        ),
      { readOnly: true },
    );
    if (!known.ok || sweepStep(known.value, mode, courier.arrived) === 'nothing') return leave();
    const job = await this.deps.deliveries.forSystem(context, courier.deliveryId);
    if (job === undefined || job.courierId !== courier.courierId) return leave();
    const stop = job[courier.stop];
    const place = await this.deps.unitOfWork.run(
      market,
      async () => ok(await placeOfStop(this.deps, market, stop)),
      { readOnly: true },
    );
    if (!place.ok) return;
    const target = pinInUse(place.value, settings)?.point ?? stop.point;
    const now = this.deps.clock.now();
    if (!isPresent(courier.position, target, settings.autoArrival, now)) return leave();
    const dwell = dwelling(previous, courier.courierId, now, settings.autoArrival.dwellSeconds);
    const saved = await this.deps.unitOfWork.run(market, async () => {
      await this.deps.places.savePresence(market, {
        deliveryId: courier.deliveryId,
        stop: courier.stop,
        courierId: courier.courierId,
        since: dwell.since,
        lastSeenAt: dwell.lastSeenAt,
      });
      if (!dwell.arrived) return ok(undefined);
      const row = await this.deps.places.findArrival(
        market,
        courier.deliveryId,
        courier.stop,
        courier.courierId,
      );
      if (sweepStep(row, mode, courier.arrived) === 'nothing') return ok(undefined);
      const arrival: Arrival = {
        deliveryId: courier.deliveryId,
        stop: courier.stop,
        courierId: courier.courierId,
        mode,
        detectedAt: row?.detectedAt ?? now,
        manualAt: row?.manualAt ?? null,
        applied: false,
        undoneAt: null,
        createdAt: row?.createdAt ?? now,
      };
      await this.deps.places.saveArrival(market, arrival);
      return ok(arrival);
    });
    if (!saved.ok || saved.value === undefined) return;
    totals.detected += 1;
    if (mode !== 'on' || courier.arrived) return;
    const applied = await this.deps.deliveries.recordArrival(
      context,
      courier.deliveryId,
      courier.courierId,
      courier.stop,
    );
    if (!applied) return;
    await this.deps.unitOfWork.run(market, async () => {
      const row = await this.deps.places.findArrival(
        market,
        courier.deliveryId,
        courier.stop,
        courier.courierId,
      );
      if (row !== undefined) {
        await this.deps.places.saveArrival(market, { ...row, mode: 'on', applied: true });
      }
      return ok(undefined);
    });
    totals.applied += 1;
  }
}

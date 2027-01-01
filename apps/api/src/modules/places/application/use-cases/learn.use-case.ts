import {
  err,
  ok,
  type CallContext,
  type Id,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { metresBetween } from '../../domain/distance';
import { referencePoint } from '../../domain/pin';
import type { StopKind } from '../../domain/place';
import { ACCESS_DENIED, type PlacesFailure } from '../failure';
import type { CourierTracking } from '../ports';
import {
  isSystem,
  placeForStop,
  placeOfStop,
  withSample,
  type PlacesDependencies,
} from '../places';

export interface StopEventInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: Id<'Delivery'>;
  readonly courierId: string;
  readonly stop: StopKind;
  readonly at: Temporal.Instant;
}

export interface LearnDependencies extends PlacesDependencies {
  readonly tracking: CourierTracking;
}

/**
 * The parcel changed hands: where the courier stood then is a sample of the place's pin, when
 * the reading was accurate and near the booked point. Once per event. Rule `system`.
 */
export class LearnFromHandover extends UseCase<StopEventInput, boolean, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.learn-from-handover',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LearnDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StopEventInput,
  ): Promise<Result<boolean, PlacesFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    if (!settings.learnedPin.enabled) return ok(false);
    const job = await this.deps.deliveries.forSystem(context, input.deliveryId);
    if (job === undefined) return ok(false);
    const stop = job[input.stop];
    const position = await this.deps.tracking.positionAt(
      context,
      input.deliveryId,
      input.courierId,
      input.at,
    );
    if (position === null || position.accuracyMetres > settings.autoArrival.maxAccuracyMetres) {
      return ok(false);
    }
    const handled = await this.deps.unitOfWork.runOnce(market, input.delivery, async () => {
      const known = await placeOfStop(this.deps, market, stop);
      const away = metresBetween(position.point, referencePoint(known, stop));
      if (away > settings.learnedPin.maxShiftMetres) return ok(false);
      const place = known ?? (await placeForStop(this.deps, market, stop));
      const next = await withSample(
        this.deps,
        market,
        place,
        stop,
        { kind: 'proof', point: position.point, authorAccountId: null, recordedAt: input.at },
        settings,
      );
      await this.deps.places.save(market, next);
      return ok(true);
    });
    if (!handled.ok) return err(ACCESS_DENIED);
    return ok(handled.value.handled && handled.value.value);
  }
}

/**
 * The delivery reached a stop: unless the geofence recorded that arrival itself, the time is
 * kept beside what the geofence saw, so shadow mode can be judged. Once per event. Rule
 * `system`.
 */
export class RecordManualArrival extends UseCase<StopEventInput, boolean, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.record-manual-arrival',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StopEventInput,
  ): Promise<Result<boolean, PlacesFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    if (this.deps.settings.get(market.marketId).autoArrival.mode === 'off') return ok(false);
    const job = await this.deps.deliveries.forSystem(context, input.deliveryId);
    const arrival = job?.arrivals[input.stop];
    if (arrival === undefined || arrival === null || arrival.automatic) return ok(false);
    const handled = await this.deps.unitOfWork.runOnce(market, input.delivery, async () => {
      const row = await this.deps.places.findArrival(
        market,
        input.deliveryId,
        input.stop,
        input.courierId,
      );
      if (row?.manualAt) return ok(false);
      await this.deps.places.saveArrival(market, {
        deliveryId: input.deliveryId,
        stop: input.stop,
        courierId: input.courierId,
        mode: row?.mode ?? null,
        detectedAt: row?.detectedAt ?? null,
        manualAt: input.at,
        applied: row?.applied ?? false,
        undoneAt: row?.undoneAt ?? null,
        createdAt: row?.createdAt ?? this.deps.clock.now(),
      });
      return ok(true);
    });
    if (!handled.ok) return err(ACCESS_DENIED);
    return ok(handled.value.handled && handled.value.value);
  }
}

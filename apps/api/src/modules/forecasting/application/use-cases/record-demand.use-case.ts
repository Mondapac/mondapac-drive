import {
  err,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { quarterOf } from '../../domain/forecast';
import { ACCESS_DENIED, type ForecastingFailure } from '../failure';
import type { DeliveryDemandReads, DemandStore, ForecastingSettingsProvider } from '../ports';

// Forecasting's demand read model (handoff 100), fed by subscribers to delivery's events: each
// booking is counted once, at its area and the local quarter hour its work is due (the booking
// for on demand, the window's start for scheduled); a cancellation takes it out of the counts.
// Bookings are counted whether the forecast is on or off, so history is there when it is
// turned on. Each event is handled once (`runOnce` through forecasting.inbox); rule `system`.

export interface RecordDemandDependencies {
  readonly demand: DemandStore;
  readonly deliveries: DeliveryDemandReads;
  readonly settings: ForecastingSettingsProvider;
  readonly unitOfWork: UnitOfWork;
}

type Outcome<T> = Promise<Result<T, ForecastingFailure>>;

export interface BookingInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
  /** The window's start of a scheduled booking (the booked event carries it). */
  readonly windowStart?: Temporal.Instant;
}

/**
 * A delivery was booked: reads its area and mode from delivery (before the unit opens) and counts
 * it once. A delivery delivery does not know is skipped; one cancelled already is kept as
 * cancelled. Rule `system`.
 */
export class RecordBooking extends UseCase<BookingInput, boolean, ForecastingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.record-booking',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RecordDemandDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: BookingInput): Outcome<boolean> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const { demand, deliveries, settings, unitOfWork } = this.deps;
    const read = await deliveries.read(context, input.deliveryId);
    const { timeZone } = settings.get(market.marketId);
    const handled = await unitOfWork.runOnce(market, input.delivery, async () => {
      if (read === undefined) return ok(false);
      if ((await demand.find(market, input.deliveryId)) !== undefined) return ok(false);
      const demandAt =
        read.mode === 'scheduled' && input.windowStart !== undefined
          ? input.windowStart
          : read.bookedAt;
      await demand.insert(market, {
        deliveryId: input.deliveryId,
        serviceAreaCode: read.serviceAreaCode,
        mode: read.mode,
        demandAt,
        ...quarterOf(demandAt, timeZone),
        cancelled: read.cancelled,
      });
      return ok(true);
    });
    if (!handled.ok) return handled;
    return ok(handled.value.handled && handled.value.value);
  }
}

export interface CancellationInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
}

/**
 * A delivery was cancelled: it leaves the counts. One not counted yet is skipped (its booking,
 * when handled, reads it as cancelled). Rule `system`.
 */
export class RecordCancellation extends UseCase<CancellationInput, boolean, ForecastingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.record-cancellation',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RecordDemandDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: CancellationInput): Outcome<boolean> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const { demand, unitOfWork } = this.deps;
    const handled = await unitOfWork.runOnce(market, input.delivery, async () => {
      const current = await demand.find(market, input.deliveryId);
      if (current === undefined || current.cancelled) return ok(false);
      await demand.markCancelled(market, input.deliveryId);
      return ok(true);
    });
    if (!handled.ok) return handled;
    return ok(handled.value.handled && handled.value.value);
  }
}

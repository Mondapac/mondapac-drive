import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BOOKING_UPDATE, BOOKING_VIEW, SANDBOX_SIMULATE } from '../../contracts/permissions';
import { changedFields, editDropoff, type DropoffChanges } from '../../domain/admin-operations';
import { applyDeliveryEvent, type DeliveryState } from '../../domain/delivery';
import type { DeliveryStatus } from '../../domain/delivery-status';
import { simulatedEvent, type SimulationStep } from '../../domain/sandbox-simulation';
import {
  ACCESS_DENIED,
  merchantOf,
  notFound,
  saveChange,
  type DeliveryAccessDependencies,
} from '../deliveries';
import { refusingBrokenRules, type DeliveryFailure } from '../failure';
import type { DeliverySummary } from '../ports';

// The merchant's side of the public API v1 (package 104) that the carrier routes lacked: a page
// of its own deliveries, a change to the drop-off instructions before pickup, and, in a sandbox
// Market only, a simulated courier step. The merchant is always the key's; another merchant's
// delivery answers `delivery.not-found` as a missing one.

const logger = new Logger('MerchantApiDeliveries');

/** The most rows one page may ask for. */
export const MAX_MERCHANT_PAGE = 100;

export interface ListBookingsInput {
  readonly limit: number;
  /** The last id of the previous page (newest first). */
  readonly before?: Id<'Delivery'>;
  readonly statuses?: readonly DeliveryStatus[];
  /** The merchant's own reference, exactly. */
  readonly externalReference?: string;
  /** Free text over the reference, drop-off and number (the portal's search). */
  readonly search?: string;
  /** Booked at or after `bookedFrom` and before `bookedTo`. */
  readonly bookedFrom?: Temporal.Instant;
  readonly bookedTo?: Temporal.Instant;
}

/** One row of the merchant's list: no courier, no seller, no points, no exception flag. */
export type BookingSummary = Pick<
  DeliverySummary,
  | 'id'
  | 'number'
  | 'externalReference'
  | 'status'
  | 'mode'
  | 'window'
  | 'vehicle'
  | 'temperature'
  | 'pickupPostcode'
  | 'dropoffPostcode'
  | 'total'
  | 'attempt'
  | 'createdAt'
  | 'deliveredAt'
>;

export interface BookingPage {
  readonly items: readonly BookingSummary[];
  /** The `before` of the next page, or null on the last. */
  readonly next: Id<'Delivery'> | null;
}

function summaryOf(row: DeliverySummary): BookingSummary {
  return {
    id: row.id,
    number: row.number,
    externalReference: row.externalReference,
    status: row.status,
    mode: row.mode,
    ...(row.window === undefined ? {} : { window: row.window }),
    vehicle: row.vehicle,
    temperature: row.temperature,
    pickupPostcode: row.pickupPostcode,
    dropoffPostcode: row.dropoffPostcode,
    total: row.total,
    attempt: row.attempt,
    createdAt: row.createdAt,
    ...(row.deliveredAt === undefined ? {} : { deliveredAt: row.deliveredAt }),
  };
}

/**
 * A page of the merchant's own deliveries, newest first. Rule `permissions
 * [delivery.booking.view]`. The filter always carries the key's merchant.
 */
export class ListBookings extends UseCase<ListBookingsInput, BookingPage, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.list-bookings',
    rule: { kind: 'permissions', allOf: [BOOKING_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListBookingsInput,
  ): Promise<Result<BookingPage, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return Promise.resolve(err(ACCESS_DENIED));
    const limit = Math.min(Math.max(Math.trunc(input.limit), 1), MAX_MERCHANT_PAGE);
    const { market } = context;
    // The reference narrows through the free-text search, then exactly here: the search is a
    // substring match over other fields too.
    const reference = input.externalReference;
    const text = (reference ?? input.search)?.toLowerCase().replace(/[%_\\]/gu, '');
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const rows = await this.deps.deliveries.list(market, {
          merchantId,
          ...(text === undefined || text === '' ? {} : { text }),
          ...(input.statuses === undefined ? {} : { statuses: input.statuses }),
          ...(input.bookedFrom === undefined ? {} : { bookedFrom: input.bookedFrom }),
          ...(input.bookedTo === undefined ? {} : { bookedTo: input.bookedTo }),
          ...(input.before === undefined ? {} : { before: input.before }),
          limit: limit + 1,
        });
        const own = rows.filter(
          (row) =>
            row.merchantId === merchantId &&
            (reference === undefined || row.externalReference === reference),
        );
        const page = own.slice(0, limit);
        const next = rows.length > limit ? rows[limit - 1]!.id : null;
        return ok({ items: page.map(summaryOf), next });
      },
      { readOnly: true },
    );
  }
}

export interface UpdateInstructionsInput {
  readonly deliveryId: Id<'Delivery'>;
  readonly changes: DropoffChanges;
}

/**
 * The merchant changes the drop-off contact or notes of its own delivery before pickup (the
 * address stays: a new address is a new price, so a new booking). Rule `permissions
 * [delivery.booking.update]`. Logs which fields changed, never their values.
 */
export class UpdateBookingInstructions extends UseCase<
  UpdateInstructionsInput,
  DeliveryState,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.update-booking-instructions',
    rule: { kind: 'permissions', allOf: [BOOKING_UPDATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: UpdateInstructionsInput,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined || delivery.merchantId !== merchantId) {
          return err(notFound(input.deliveryId));
        }
        const fields = changedFields(delivery.dropoff, input.changes);
        const next = editDropoff(delivery, input.changes);
        await this.deps.deliveries.update(market, next, delivery.version);
        logger.log({
          msg: 'delivery.update-booking-instructions',
          deliveryId: delivery.id,
          fields: fields.join(','),
          correlationId: context.correlationId,
        });
        return ok(next);
      }),
    );
  }
}

export interface SimulateStepInput {
  readonly deliveryId: Id<'Delivery'>;
  readonly step: SimulationStep;
}

const NOT_SANDBOX: DeliveryFailure = Object.freeze({
  code: 'api.sandbox-only',
  message: 'Only a sandbox Market simulates couriers',
});

/**
 * In a sandbox Market, the merchant moves its own delivery one simulated courier step on (or
 * fails it at the door), with the outbox events a real courier's report writes, so its webhooks
 * fire. Rule `permissions [delivery.sandbox.simulate]`. A live Market (no sandbox courier in its
 * settings) refuses with `api.sandbox-only` before reading anything.
 */
export class SimulateCourierStep extends UseCase<
  SimulateStepInput,
  DeliveryState,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.simulate-courier-step',
    rule: { kind: 'permissions', allOf: [SANDBOX_SIMULATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SimulateStepInput,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    if (settings.sandboxCourierId === undefined) return Promise.resolve(err(NOT_SANDBOX));
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined || delivery.merchantId !== merchantId) {
          return err(notFound(input.deliveryId));
        }
        const event = simulatedEvent(delivery, input.step, settings);
        const next = applyDeliveryEvent(delivery, event, this.deps.clock.now(), settings);
        await saveChange(this.deps, context, delivery, next);
        return ok(next);
      }),
    );
  }
}

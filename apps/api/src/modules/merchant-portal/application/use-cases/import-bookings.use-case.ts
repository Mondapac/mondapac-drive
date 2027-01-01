import { Logger } from '@nestjs/common';
import { ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, IdGenerator, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BOOKING_CREATE, type BookDelivery, type QuoteDelivery } from '../../../delivery';

export type BookingInput = Parameters<BookDelivery['execute']>[1];

/** One row of the file: a booking the schema accepted, or why it did not. */
export type ImportRowInput =
  | { readonly row: number; readonly externalReference: string; readonly booking: BookingInput }
  | {
      readonly row: number;
      readonly externalReference: string;
      readonly error: { readonly code: string; readonly field?: string };
    };

export interface ImportBookingsInput {
  readonly rows: readonly ImportRowInput[];
  readonly dryRun: boolean;
}

export interface ImportRowResult {
  readonly row: number;
  readonly ok: boolean;
  readonly externalReference: string;
  readonly deliveryId?: string;
  readonly error?: { readonly code: string; readonly field?: string };
}

export interface ImportBookingsOutput {
  readonly importId: string;
  readonly rows: readonly ImportRowResult[];
}

export interface ImportBookingsDependencies {
  readonly quoteDelivery: QuoteDelivery;
  readonly bookDelivery: BookDelivery;
  readonly ids: IdGenerator;
}

const quoteOf = (booking: BookingInput) => {
  const stop = (s: BookingInput['pickup']) => ({
    postcode: s.postcode,
    ...(s.address === undefined ? {} : { address: s.address }),
    ...(s.point === undefined ? {} : { point: s.point }),
  });
  return {
    pickup: stop(booking.pickup),
    dropoff: stop(booking.dropoff),
    parcel: booking.parcel,
    mode: booking.mode,
    ...(booking.window === undefined ? {} : { window: booking.window }),
    ...(booking.vehicle === undefined ? {} : { vehicle: booking.vehicle }),
  };
};

/**
 * Books many deliveries from one file (package 106). Rule `permissions
 * [delivery.booking.create]`, and each row goes through delivery's own quote and booking use
 * cases, so every rule of a single booking holds. Every row is checked and priced first; when
 * any row fails, or in a dry run, nothing is booked. A booking is idempotent on its
 * `externalReference`, so sending the file again books nothing twice. A booking can still fail
 * after the check (the price or the schedule changed): that row answers its error and the others
 * stand.
 */
export class ImportBookings extends UseCase<
  ImportBookingsInput,
  ImportBookingsOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'merchant-portal.import-bookings',
    rule: { kind: 'permissions', allOf: [BOOKING_CREATE.key] },
  };

  readonly #logger = new Logger('ImportBookings');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ImportBookingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ImportBookingsInput,
  ): Promise<Result<ImportBookingsOutput, { readonly code: 'access.denied' }>> {
    const seen = new Set<string>();
    const checked: ImportRowResult[] = [];
    for (const row of input.rows) {
      const base = { row: row.row, externalReference: row.externalReference };
      if ('error' in row) {
        checked.push({ ...base, ok: false, error: row.error });
        continue;
      }
      if (seen.has(row.externalReference)) {
        const error = { code: 'reference.repeated', field: 'externalReference' };
        checked.push({ ...base, ok: false, error });
        continue;
      }
      seen.add(row.externalReference);
      const priced = await this.deps.quoteDelivery.execute(context, quoteOf(row.booking));
      checked.push(
        priced.ok
          ? { ...base, ok: true }
          : { ...base, ok: false, error: { code: priced.error.code } },
      );
    }
    const importId = this.deps.ids.next();
    let rows: readonly ImportRowResult[] = checked;
    if (!input.dryRun && checked.every((row) => row.ok)) {
      const booked: ImportRowResult[] = [];
      for (const row of input.rows) {
        if ('error' in row) continue;
        const base = { row: row.row, externalReference: row.externalReference };
        const result = await this.deps.bookDelivery.execute(context, row.booking);
        booked.push(
          result.ok
            ? { ...base, ok: true, deliveryId: result.value.delivery.id }
            : { ...base, ok: false, error: { code: result.error.code } },
        );
      }
      rows = booked;
    }
    this.#logger.log({
      msg: 'merchant-portal.import-bookings',
      importId,
      dryRun: input.dryRun,
      rows: rows.length,
      failed: rows.filter((row) => !row.ok).length,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ importId, rows });
  }
}

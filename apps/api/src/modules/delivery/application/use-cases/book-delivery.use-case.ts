import { err, ok } from '@mondapac-drive/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { BOOKING_CREATE } from '../../contracts/permissions';
import { createDelivery, type DeliveryState, type Stop } from '../../domain/delivery';
import { bookedEvent } from '../../domain/events/delivery-events';
import { prepMinutesOf, readyFactsOf } from '../../domain/sellers-sla';
import { ACCESS_DENIED, merchantOf } from '../deliveries';
import { refusingBrokenRules, type DeliveryFailure } from '../failure';
import type { DeliveryPricing, QuoteDeliveryInput } from '../pricing';
import type { DeliveryRepository, MarketSettingsProvider, ParcelCustodyRepository } from '../ports';
import type { CustodyEntry } from '../../domain/custody';
import { labelsFor } from '../../domain/parcel-labels';
import { NO_SCANNING } from '../../domain/parcel-scanning';
import {
  checkReturn,
  withReturnFee,
  type ReturnRequest,
  type ReturnTerms,
} from '../../domain/returns';
import { requirementFor, type VerificationRequirement } from '../../domain/verification';
import type { DeliveryTermsRepository } from '../ports';
import { DeliveryDomainError } from '../../domain/errors';
import { checkJoinOrder, checkSettingsOf, termsOfBooking } from './returns-verification.use-case';

/** A stop as booked: its point may be left out, then it is geocoded from the address. */
export type BookedStop = Omit<Stop, 'point' | 'suburb' | 'geocodePrecision'> & {
  readonly point?: Stop['point'];
};

export interface BookDeliveryInput extends Omit<QuoteDeliveryInput, 'pickup' | 'dropoff'> {
  readonly externalReference: string;
  /** The reference the recipient sees (package 109); absent, `externalReference` is shown. */
  readonly displayReference?: string;
  readonly pickup: BookedStop;
  /**
   * The drop-off, with the recipient's language for the SMS when the booking names one: a
   * canonical BCP 47 tag (`fa`, `pt-BR`), stored beside the delivery and never part of its stop.
   */
  readonly dropoff: BookedStop & { readonly language?: string };
  /** The total the merchant accepted from a quote; booking fails if the price has changed. */
  readonly expectedTotal?: bigint;
  /**
   * What the marketplace charged its customer for delivery at checkout, in minor units of the
   * Market's currency (package 67). Absent when not reported. Stored for settlement
   * reconciliation, never in an event and never shown to the courier.
   */
  readonly checkoutFee?: bigint;
  /**
   * The seller's expected prep minutes (package 101): the order is expected ready this long
   * after booking. Absent, an on-demand booking takes the Market's default (`seller-sla`).
   */
  readonly prepMinutes?: number;
  /**
   * The parcels, each with the merchant's barcode or none (package 93): a parcel without one gets
   * a Drive code and label. Absent: one Drive-labelled parcel.
   */
  readonly parcels?: readonly { readonly barcode?: string }[];
  /**
   * A return (package 102): the parcel goes from the customer (the pickup) back to the seller or a
   * hub (the drop-off), with a return type of the Market and that type's fee on top.
   */
  readonly return?: ReturnRequest;
  /** The merchant order this delivery is a part of, for multi-seller orders (package 102). */
  readonly orderReference?: string;
  /** The restricted item categories carried, for the ID and age check (package 102). */
  readonly itemCategories?: readonly string[];
}

/** The stop as stored: the request's, at its point, with the geocoder's suburb if any. */
function stopOf(
  stop: BookedStop,
  point: Stop['point'],
  suburb: string | undefined,
  precision: Stop['geocodePrecision'],
): Stop {
  return {
    ...stop,
    point,
    ...(suburb === undefined ? {} : { suburb }),
    ...(precision === undefined ? {} : { geocodePrecision: precision }),
  };
}

/** The drop-off as a stop: the language is kept beside the delivery, not in its stop. */
function withoutLanguage(stop: BookDeliveryInput['dropoff']): BookedStop {
  const { language, ...rest } = stop;
  void language;
  return rest;
}

export interface BookedDelivery {
  readonly delivery: DeliveryState;
  readonly created: boolean;
}

export interface BookDeliveryDependencies {
  readonly pricing: DeliveryPricing;
  readonly deliveries: DeliveryRepository;
  readonly unitOfWork: UnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly outbox: OutboxWriter;
  /** Parcel labels (package 93). */
  readonly custody: ParcelCustodyRepository;
  /** The Market's settings, for the seller SLA's prep minutes (package 101). */
  readonly markets?: MarketSettingsProvider;
  /** Returns, orders and ID checks (package 102). */
  readonly terms?: DeliveryTermsRepository;
}

/**
 * Books a delivery for the merchant of the API key. Rule `permissions [delivery.booking.create]`.
 * The merchant is the actor's, never a field of the request, so a key books only for its own
 * merchant. Idempotent on (merchant, external reference): a retry, also one that races the first
 * request, returns the delivery already booked instead of creating a second one. A new booking
 * writes `delivery.booked.v1` in the unit of the insert; a repeated one writes nothing.
 */
export class BookDelivery extends UseCase<BookDeliveryInput, BookedDelivery, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.book-delivery',
    rule: { kind: 'permissions', allOf: [BOOKING_CREATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BookDeliveryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BookDeliveryInput,
  ): Promise<Result<BookedDelivery, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const booked = await this.booked(market, merchantId, input.externalReference);
    if (booked !== undefined) return ok({ delivery: booked, created: false });

    // The return and the item categories first (package 102): a refusal costs no quote.
    const extras = await this.checkExtras(market, merchantId, input);
    if (!extras.ok) return extras;
    const { ret, requirement } = extras.value;

    // Pricing reads no row, so it runs before the unit (marketplace persistence design 3.4).
    const quoted = await this.deps.pricing.price(market, input, merchantId);
    if (!quoted.ok) return quoted;
    const { serviceArea, pickupPoint, dropoffPoint, pickupSuburb, dropoffSuburb } = quoted.value;
    const quote =
      ret === undefined || this.deps.markets === undefined
        ? quoted.value.quote
        : withReturnFee(quoted.value.quote, ret.fee, this.deps.markets.get(market.marketId));
    const { pickupPrecision, dropoffPrecision } = quoted.value;
    if (input.expectedTotal !== undefined && input.expectedTotal !== quote.total.amount) {
      return err({
        code: 'quote.price-changed',
        message: `The price is now ${quote.total.amount} ${quote.total.currency}; quote again`,
      });
    }

    return refusingBrokenRules(async () => {
      const delivery = createDelivery({
        id: this.deps.ids.next<'Delivery'>(),
        marketId: market.marketId,
        merchantId,
        externalReference: input.externalReference,
        ...(input.displayReference === undefined
          ? {}
          : { displayReference: input.displayReference }),
        serviceAreaCode: serviceArea.code,
        pickup: stopOf(input.pickup, pickupPoint, pickupSuburb, pickupPrecision),
        dropoff: stopOf(
          withoutLanguage(input.dropoff),
          dropoffPoint,
          dropoffSuburb,
          dropoffPrecision,
        ),
        parcel: input.parcel,
        mode: input.mode,
        window: input.window,
        quote,
        createdAt: this.deps.clock.now(),
      });
      const sla = this.deps.markets?.get(market.marketId).sellers.sla;
      const ready = readyFactsOf(
        sla === undefined
          ? (input.prepMinutes ?? null)
          : prepMinutesOf(input.prepMinutes, delivery.mode, sla),
        delivery.createdAt,
      );
      const maxParcels = (this.deps.markets?.get(market.marketId).scanning ?? NO_SCANNING)
        .maxParcels;
      const labels = labelsFor(delivery.id, input.parcels, maxParcels);
      const labelled: CustodyEntry[] = labels.map((label) => ({
        id: this.deps.ids.next<'CustodyEvent'>(),
        deliveryId: delivery.id,
        attempt: 1,
        step: 'labelled',
        stage: null,
        code: label.code,
        parcelSeq: label.seq,
        method: null,
        reason: null,
        actor: { kind: 'merchant', id: merchantId },
        point: null,
        at: delivery.createdAt,
      }));
      const terms = termsOfBooking(delivery, input, ret, requirement);
      return this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<BookedDelivery, DeliveryFailure>> => {
          if (this.deps.terms !== undefined) {
            await checkJoinOrder(
              this.deps.terms,
              this.deps.markets,
              market,
              delivery,
              input.orderReference,
            );
          }
          if (
            await this.deps.deliveries.insert(
              market,
              delivery,
              input.checkoutFee,
              input.dropoff.language,
              ready,
            )
          ) {
            await this.deps.custody.insertLabels(market, delivery.id, labels, labelled);
            if (terms !== undefined) await this.deps.terms?.insert(market, terms);
            await this.deps.outbox.append(context, [bookedEvent(delivery)]);
            return ok({ delivery, created: true });
          }
          // The same reference was booked meanwhile: answer with that delivery.
          const existing = await this.deps.deliveries.findByExternalReference(
            market,
            merchantId,
            input.externalReference,
          );
          return existing
            ? ok({ delivery: existing, created: false })
            : err({
                code: 'delivery.conflict',
                message: 'The delivery could not be booked; retry',
              });
        },
      );
    });
  }

  /**
   * A return's type, window and original delivery, and the requirement of the item categories;
   * refused as a broken rule. Without the Market's settings (a test double) nothing is asked.
   */
  private async checkExtras(
    market: MarketContext,
    merchantId: Id<'Merchant'>,
    input: BookDeliveryInput,
  ): Promise<
    Result<{ ret?: ReturnTerms; requirement?: VerificationRequirement }, DeliveryFailure>
  > {
    const { markets, terms } = this.deps;
    if (markets === undefined || terms === undefined) {
      if (input.return !== undefined || (input.itemCategories?.length ?? 0) > 0) {
        return err({ code: 'return.off', message: 'Returns are not taken here' });
      }
      return ok({});
    }
    const settings = checkSettingsOf(markets.get(market.marketId));
    const request = input.return;
    const original =
      request?.originalDeliveryId === undefined
        ? undefined
        : await this.deps.unitOfWork.run(
            market,
            async () =>
              ok(await this.deps.deliveries.findById(market, request.originalDeliveryId!)),
            { readOnly: true },
          );
    return refusingBrokenRules(() => {
      if (original !== undefined && !original.ok) {
        throw new DeliveryDomainError(
          'return.original-not-found',
          'The original delivery was not found',
        );
      }
      const ret =
        request === undefined
          ? undefined
          : checkReturn(
              settings.returns,
              request,
              input.mode,
              original?.value ?? null,
              merchantId,
              this.deps.clock.now(),
            );
      const requirement = requirementFor(settings.verification, input.itemCategories);
      return Promise.resolve(
        ok({
          ...(ret === undefined ? {} : { ret }),
          ...(requirement === undefined ? {} : { requirement }),
        }),
      );
    });
  }

  private async booked(
    market: MarketContext,
    merchantId: Id<'Merchant'>,
    externalReference: string,
  ): Promise<DeliveryState | undefined> {
    const found = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok(
          await this.deps.deliveries.findByExternalReference(market, merchantId, externalReference),
        ),
      { readOnly: true },
    );
    return found.ok ? found.value : undefined;
  }
}

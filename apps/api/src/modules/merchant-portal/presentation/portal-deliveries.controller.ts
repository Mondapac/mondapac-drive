import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext, type Id } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  BookDelivery,
  CancelBooking,
  createDeliveryBody,
  ListBookings,
  QuoteDelivery,
  quoteBody,
  UpdateBookingInstructions,
  ViewBooking,
  type MerchantDelivery,
} from '../../delivery';
import {
  cancelBody,
  instructionsBody,
  presentDelivery,
  presentQuote,
  presentSummary,
  proofOf,
} from '../../merchant-api';
import { IssueMerchantTrackingLink } from '../../tracking';
import {
  ImportBookings,
  type ImportRowInput,
} from '../application/use-cases/import-bookings.use-case';
import { bookingOf, parseImportFile } from '../domain/csv';
import { answer, fail, parsed, portalSettings, requireFeature } from './portal-http';
import { idempotencyKey, importBody, portalListQuery } from './portal.schemas';

/** The largest file, in bytes of UTF-8 (package 106). */
export const MAX_IMPORT_BYTES = 512 * 1024;

const FINAL: ReadonlySet<string> = new Set(['DELIVERED', 'CANCELLED', 'RETURNED']);

function deliveryIdOf(raw: string): Id<'Delivery'> {
  const id = parseId<'Delivery'>(raw.toLowerCase());
  if (!id.ok) throw fail(404, 'delivery.not-found');
  return id.value;
}

const objectOf = (body: unknown): Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};

/**
 * Bookings of the signed-in store (package 106): the same use cases as the API v1, with the
 * portal session's merchant. Every route reads the session; the use cases check the store role's
 * keys, and another store's delivery answers 404 as a missing one.
 */
@ApiTags('merchant-portal')
@RoutePopulation('merchant-user')
@Controller('merchant-portal')
export class PortalDeliveriesController {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly quoteDelivery: QuoteDelivery,
    private readonly bookDelivery: BookDelivery,
    private readonly viewBooking: ViewBooking,
    private readonly listBookings: ListBookings,
    private readonly updateInstructions: UpdateBookingInstructions,
    private readonly cancelBooking: CancelBooking,
    private readonly trackingLink: IssueMerchantTrackingLink,
    private readonly importBookings: ImportBookings,
    private readonly limits: SubjectRateLimits,
  ) {}

  @Post('quotes')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Price a delivery without booking it' })
  async quote(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => quoteBody.parse(body));
    this.scheduledAllowed(context, input.mode);
    await this.countRequest(context);
    const { quote, serviceArea } = answer(await this.quoteDelivery.execute(context, input));
    return { object: 'quote', serviceArea: serviceArea.code, ...presentQuote(quote) };
  }

  @Post('deliveries')
  @ReadsSession()
  @ApiOperation({ summary: 'Book a delivery; idempotent on its reference or idempotencyKey' })
  async create(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { idempotencyKey: rawKey, externalReference, ...rest } = objectOf(body);
    const key = parsed(() => idempotencyKey.parse(rawKey));
    // Without a reference of its own the booking takes one from the key, so a retry still
    // answers the first booking.
    const reference =
      externalReference === undefined || externalReference === ''
        ? `portal-${key ?? crypto.randomUUID()}`
        : externalReference;
    const input = parsed(() => createDeliveryBody.parse({ ...rest, externalReference: reference }));
    this.scheduledAllowed(context, input.mode);
    await this.countRequest(context);
    const { delivery, created } = answer(await this.bookDelivery.execute(context, input));
    res.status(created ? 201 : 200);
    return presentDelivery(delivery);
  }

  @Get('deliveries')
  @ReadsSession()
  @ApiOperation({ summary: "A page of the store's deliveries, newest first" })
  async list(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => portalListQuery.parse(query));
    const zone = this.markets.get(context.market.marketId).timezone;
    const page = answer(
      await this.listBookings.execute(context, {
        limit: input.limit,
        ...(input.starting_after === undefined
          ? {}
          : { before: input.starting_after as Id<'Delivery'> }),
        ...(input.status === undefined ? {} : { statuses: input.status }),
        ...(input.q === undefined || input.q.trim() === '' ? {} : { search: input.q.trim() }),
        ...(input.from === undefined
          ? {}
          : { bookedFrom: input.from.toZonedDateTime(zone).toInstant() }),
        ...(input.to === undefined
          ? {}
          : { bookedTo: input.to.add({ days: 1 }).toZonedDateTime(zone).toInstant() }),
      }),
    );
    return { data: page.items.map(presentSummary), next_cursor: page.next };
  }

  @Get('deliveries/:id')
  @ReadsSession()
  @ApiOperation({ summary: 'One delivery with its timeline' })
  async get(@Call() context: CallContext, @Param('id') id: string) {
    const body = presentDelivery(await this.own(context, id));
    return { ...body, timeline: body.history };
  }

  @Post('deliveries/:id/tracking-link')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'A new tracking link for an active delivery of the store' })
  async tracking(@Call() context: CallContext, @Param('id') id: string) {
    // The store's own delivery first: tracking does not know whose a delivery is.
    const delivery = await this.own(context, id);
    if (FINAL.has(delivery.status)) throw fail(422, 'tracking.ended');
    await this.countRequest(context);
    const link = answer(await this.trackingLink.execute(context, { deliveryId: delivery.id }));
    return { url: link.url, expiresAt: link.expiresAt.toString() };
  }

  @Post('deliveries/:id/cancel')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Cancel a delivery before pickup' })
  async cancel(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const deliveryId = deliveryIdOf(id);
    const { reason } = parsed(() => cancelBody.parse(body));
    return presentDelivery(
      answer(await this.cancelBooking.execute(context, { deliveryId, reason })),
    );
  }

  @Patch('deliveries/:id/instructions')
  @ReadsSession()
  @ApiOperation({ summary: 'Change the drop-off contact or notes before pickup' })
  async instructions(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const deliveryId = deliveryIdOf(id);
    const changes = parsed(() => instructionsBody.parse(body));
    return presentDelivery(
      answer(await this.updateInstructions.execute(context, { deliveryId, changes })),
    );
  }

  @Get('deliveries/:id/proof')
  @ReadsSession()
  @ApiOperation({ summary: 'Proof of delivery, once delivered' })
  async proof(@Call() context: CallContext, @Param('id') id: string) {
    const delivery = await this.own(context, id);
    const proof = proofOf(delivery);
    if (proof === null) throw fail(404, 'proof.not-delivered');
    return { object: 'proof_of_delivery', deliveryId: delivery.id, ...proof };
  }

  @Post('deliveries/:id/book-again')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'A new booking prefilled from a past one; nothing is booked' })
  async bookAgain(@Call() context: CallContext, @Param('id') id: string) {
    const delivery = await this.own(context, id);
    return {
      pickup: delivery.pickup,
      dropoff: delivery.dropoff,
      parcel: delivery.parcel,
      mode: 'on_demand' as const,
    };
  }

  @Post('imports')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Check, then book, many deliveries from a CSV file' })
  async imports(@Call() context: CallContext, @Body() body: unknown) {
    requireFeature(this.markets, context, 'bulkImport');
    const { csv, dryRun } = parsed(() => importBody.parse(body));
    if (Buffer.byteLength(csv, 'utf8') > MAX_IMPORT_BYTES) throw fail(413, 'csv.too-large');
    const settings = portalSettings(this.markets, context);
    const file = parseImportFile(csv, settings.maxImportRows);
    if (!file.ok) {
      const { reason, ...details } = file.error;
      throw fail(400, `csv.${reason}`, details);
    }
    const rows = file.value.map(({ row, cells }): ImportRowInput => {
      const externalReference = cells.externalReference ?? '';
      const booking = createDeliveryBody.safeParse(bookingOf(cells));
      if (!booking.success) {
        const field = booking.error.issues[0]!.path.join('.');
        return { row, externalReference, error: { code: 'validation.failed', field } };
      }
      if (booking.data.mode === 'scheduled' && !settings.features.scheduledOrders) {
        return {
          row,
          externalReference,
          error: { code: 'feature.disabled', field: 'windowStart' },
        };
      }
      return { row, externalReference, booking: booking.data };
    });
    await this.count(context, 'merchant-portal-import', settings.importRowsPerHour, rows.length);
    return answer(await this.importBookings.execute(context, { rows, dryRun }));
  }

  /** The store's quotes and bookings a minute: the Market's per-key limit of the API. */
  private async countRequest(context: CallContext): Promise<void> {
    const market = this.markets.get(context.market.marketId);
    const limit =
      market.merchantApi?.defaultRequestsPerMinute ?? market.requestLimits.defaultPerMinute;
    await this.count(context, 'merchant-portal-request', limit, 1);
  }

  /** Counts per store; over the limit is 429. A counter that cannot be read fails closed. */
  private async count(
    context: CallContext,
    limitClass: 'merchant-portal-import' | 'merchant-portal-request',
    limit: number,
    points: number,
  ): Promise<void> {
    const { actor, market } = context;
    // A caller without a store is refused by the use case; nothing to count.
    if (actor.kind !== 'authenticated' || actor.merchantId === null) return;
    const counted = await this.limits.count(
      limitClass,
      `${market.marketId}:${actor.merchantId}`,
      points,
    );
    if (counted.count > limit) {
      throw fail(429, 'request.throttled', { retryAfterSeconds: counted.retryAfterSeconds });
    }
  }

  private async own(context: CallContext, id: string): Promise<MerchantDelivery> {
    const deliveryId = deliveryIdOf(id);
    return answer(await this.viewBooking.execute(context, { deliveryId }));
  }

  private scheduledAllowed(context: CallContext, mode: string): void {
    if (mode === 'scheduled') requireFeature(this.markets, context, 'scheduledOrders');
  }
}

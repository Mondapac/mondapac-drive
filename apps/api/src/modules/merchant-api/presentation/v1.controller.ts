import { GatesApiKeysInHandler } from '../../../platform/api-key-policy';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseFilters,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext, type Id } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  BookDelivery,
  CancelBooking,
  createDeliveryBody,
  ListBookings,
  QuoteDelivery,
  quoteBody,
  SimulateCourierStep,
  UpdateBookingInstructions,
  ViewBooking,
} from '../../delivery';
import {
  ChangeWebhookEventTypes,
  DisableWebhookSubscription,
  ListWebhookSubscriptions,
  RotateWebhookSecret,
  SubscribeToWebhooks,
  WEBHOOK_EVENT_TYPES,
  type SubscriptionWithSecret,
} from '../../notifications';
import {
  AuthoriseApiCall,
  BeginIdempotentRequest,
  FinishIdempotentRequest,
  type ApiAccess,
} from '../application/use-cases/api-access.use-case';
import { IssueDeliveryTrackingLink } from '../application/use-cases/tracking-link.use-case';
import type { StoredAnswer } from '../domain/idempotency';
import type { ApiScope } from '../domain/scopes';
import { webhookHostAllowed } from '../domain/settings';
import {
  presentDelivery,
  presentQuote,
  presentSummary,
  presentWebhook,
  proofOf,
} from './v1-presenters';
import {
  advanceBody,
  cancelBody,
  eventTypesBody,
  instructionsBody,
  listQuery,
  webhookBody,
} from './v1.schemas';
import { answer, parsed, problemOfException, ProblemDetailsFilter, refuse } from './v1-http';

/** A path id of a delivery: a malformed one answers as a missing delivery. */
function deliveryIdOf(raw: string): Id<'Delivery'> {
  const id = parseId<'Delivery'>(raw.toLowerCase());
  if (!id.ok) throw refuse(404, 'delivery.not-found');
  return id.value;
}

function subscriptionIdOf(raw: string): string {
  const id = parseId(raw.toLowerCase());
  if (!id.ok) throw refuse(404, 'webhook-subscription.not-found');
  return id.value;
}

const IDEMPOTENCY = {
  name: 'Idempotency-Key',
  required: false,
  description:
    'A unique key (a UUID) per operation: a retry with the same key and body answers the first ' +
    'answer again, with `Idempotent-Replayed: true`.',
};

const withSecret = ({ subscription, secret }: SubscriptionWithSecret) => ({
  ...presentWebhook(subscription),
  secret,
});

/**
 * The public merchant API v1 (package 104) for outside stores and their plugins
 * (`Authorization: Bearer <merchant API key>`, `x-market-id`): quotes, deliveries (book, list,
 * read, change instructions, cancel, proof, tracking link), webhook endpoints, the key's own
 * account and, in a sandbox Market, a simulated courier. Every route first passes
 * `AuthoriseApiCall` (API on, the key's scope, its per-minute limit, `RateLimit-*` headers);
 * unsafe routes honour `Idempotency-Key`. Every refusal is RFC 9457 `application/problem+json`.
 * The merchant is always the key's: another merchant's delivery answers 404 as a missing one.
 */
@ApiTags('merchant-api-v1')
@ApiBearerAuth()
@RoutePopulation('merchant')
@UseFilters(ProblemDetailsFilter)
@GatesApiKeysInHandler()
@Controller('v1')
export class MerchantApiV1Controller {
  constructor(
    private readonly authorise: AuthoriseApiCall,
    private readonly beginIdempotent: BeginIdempotentRequest,
    private readonly finishIdempotent: FinishIdempotentRequest,
    private readonly quoteDelivery: QuoteDelivery,
    private readonly bookDelivery: BookDelivery,
    private readonly viewBooking: ViewBooking,
    private readonly listBookings: ListBookings,
    private readonly updateInstructions: UpdateBookingInstructions,
    private readonly cancelBooking: CancelBooking,
    private readonly simulateStep: SimulateCourierStep,
    private readonly trackingLink: IssueDeliveryTrackingLink,
    private readonly subscribe: SubscribeToWebhooks,
    private readonly listWebhooks: ListWebhookSubscriptions,
    private readonly changeEventTypes: ChangeWebhookEventTypes,
    private readonly rotateSecret: RotateWebhookSecret,
    private readonly disableWebhook: DisableWebhookSubscription,
  ) {}

  /** Admits the request for `scope` and sets the `RateLimit-*` headers. */
  private async admit(context: CallContext, res: Response, scope?: ApiScope): Promise<ApiAccess> {
    const access = answer(
      await this.authorise.execute(context, scope === undefined ? {} : { scope }),
    );
    res.setHeader('RateLimit-Limit', String(access.limit));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, access.limit - access.used)));
    res.setHeader('RateLimit-Reset', String(access.resetSeconds));
    return access;
  }

  /**
   * Runs an unsafe request under its `Idempotency-Key`, when it carries one: a replay answers
   * the stored answer (`Idempotent-Replayed: true`); a first run stores its answer, a refusal
   * too when a retry would meet it again.
   */
  private async idempotent(
    context: CallContext,
    res: Response,
    key: string | undefined,
    request: { readonly method: string; readonly route: string; readonly body: unknown },
    run: () => Promise<StoredAnswer>,
  ): Promise<unknown> {
    if (key === undefined) {
      const first = await run();
      res.status(first.status);
      return first.body;
    }
    const start = answer(await this.beginIdempotent.execute(context, { key, ...request }));
    if (start.kind === 'replay') {
      res.setHeader('Idempotent-Replayed', 'true');
      const { status, body } = start.answer;
      if (status >= 400) {
        res.status(status).type('application/problem+json');
        return body;
      }
      res.status(status);
      return body;
    }
    let outcome: StoredAnswer;
    try {
      outcome = await run();
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 500;
      const body = error instanceof HttpException ? problemOfException(error).problem : null;
      await this.finishIdempotent.execute(context, { key, answer: { status, body } });
      throw error;
    }
    await this.finishIdempotent.execute(context, { key, answer: outcome });
    res.status(outcome.status);
    return outcome.body;
  }

  @Get('me')
  @ReadsSession()
  @ApiOperation({ summary: "The key's merchant, mode (live or test), scopes and request limit" })
  async me(@Call() context: CallContext, @Res({ passthrough: true }) res: Response) {
    const access = await this.admit(context, res);
    return {
      object: 'api_key',
      merchantId: access.merchantId,
      keyId: access.keyId,
      mode: access.mode,
      scopes: access.scopes,
      requestsPerMinute: access.limit,
      plugins: access.plugins,
    };
  }

  @Post('quotes')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Price a delivery without booking it (scope quotes:write)' })
  async quote(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'quotes:write');
    const input = parsed(() => quoteBody.parse(body));
    const { quote, serviceArea } = answer(await this.quoteDelivery.execute(context, input));
    return { object: 'quote', serviceArea: serviceArea.code, ...presentQuote(quote) };
  }

  @Post('deliveries')
  @ReadsSession()
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({
    summary: 'Book a delivery (scope deliveries:write)',
    description:
      '201 when booked, 200 when the merchant already booked this `externalReference` (the ' +
      'booking is idempotent on it too). `expectedTotal` (minor units as text) refuses a price ' +
      'that changed since the quote with 409 `quote.price-changed`.',
  })
  async create(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'deliveries:write');
    return this.idempotent(
      context,
      res,
      key,
      { method: 'POST', route: '/v1/deliveries', body },
      async () => {
        const input = parsed(() => createDeliveryBody.parse(body));
        const { delivery, created } = answer(await this.bookDelivery.execute(context, input));
        return { status: created ? 201 : 200, body: presentDelivery(delivery) };
      },
    );
  }

  @Get('deliveries')
  @ReadsSession()
  @ApiOperation({
    summary: "A page of the merchant's deliveries, newest first (scope deliveries:read)",
    description:
      'Query: `limit` (default and highest are Market settings), `starting_after` (the last id ' +
      'of the previous page), `status` (comma separated), `external_reference`. Answers ' +
      '`{ data, hasMore, nextCursor }`.',
  })
  async list(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const access = await this.admit(context, res, 'deliveries:read');
    const input = parsed(() => listQuery.parse(query));
    const limit = Math.min(input.limit ?? access.defaultPageSize, access.maxPageSize);
    const page = answer(
      await this.listBookings.execute(context, {
        limit,
        ...(input.starting_after === undefined
          ? {}
          : { before: input.starting_after as Id<'Delivery'> }),
        ...(input.status === undefined ? {} : { statuses: input.status }),
        ...(input.external_reference === undefined
          ? {}
          : { externalReference: input.external_reference }),
      }),
    );
    return {
      object: 'list',
      data: page.items.map(presentSummary),
      hasMore: page.next !== null,
      nextCursor: page.next,
    };
  }

  @Get('deliveries/:id')
  @ReadsSession()
  @ApiOperation({ summary: 'One delivery with its history (scope deliveries:read)' })
  async get(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'deliveries:read');
    const deliveryId = deliveryIdOf(id);
    return presentDelivery(answer(await this.viewBooking.execute(context, { deliveryId })));
  }

  @Patch('deliveries/:id/instructions')
  @ReadsSession()
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({
    summary: 'Change the drop-off contact or notes before pickup (scope deliveries:write)',
    description: 'The address cannot change: a new address is a new price, so a new booking.',
  })
  async instructions(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'deliveries:write');
    const deliveryId = deliveryIdOf(id);
    const route = `/v1/deliveries/${deliveryId}/instructions`;
    return this.idempotent(context, res, key, { method: 'PATCH', route, body }, async () => {
      const changes = parsed(() => instructionsBody.parse(body));
      const delivery = answer(
        await this.updateInstructions.execute(context, { deliveryId, changes }),
      );
      return { status: 200, body: presentDelivery(delivery) };
    });
  }

  @Post('deliveries/:id/cancel')
  @ReadsSession()
  @ApiHeader(IDEMPOTENCY)
  @ApiOperation({ summary: 'Cancel a delivery before pickup (scope deliveries:write)' })
  async cancel(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'deliveries:write');
    const deliveryId = deliveryIdOf(id);
    const route = `/v1/deliveries/${deliveryId}/cancel`;
    return this.idempotent(context, res, key, { method: 'POST', route, body }, async () => {
      const { reason } = parsed(() => cancelBody.parse(body));
      const delivery = answer(await this.cancelBooking.execute(context, { deliveryId, reason }));
      return { status: 200, body: presentDelivery(delivery) };
    });
  }

  @Get('deliveries/:id/proof')
  @ReadsSession()
  @ApiOperation({
    summary: 'Proof of delivery: method (pin or photo), time, attempt (scope deliveries:read)',
    description: '404 `proof.not-delivered` until the delivery is delivered.',
  })
  async proof(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'deliveries:read');
    const deliveryId = deliveryIdOf(id);
    const delivery = answer(await this.viewBooking.execute(context, { deliveryId }));
    const proof = proofOf(delivery);
    if (proof === null) throw refuse(404, 'proof.not-delivered');
    return { object: 'proof_of_delivery', deliveryId, ...proof };
  }

  @Post('deliveries/:id/tracking-link')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Issue a recipient tracking link (scope deliveries:write)',
    description: "A new link each time, valid for the Market's tracking-link lifetime.",
  })
  async tracking(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'deliveries:write');
    const deliveryId = deliveryIdOf(id);
    const link = answer(await this.trackingLink.execute(context, { deliveryId }));
    return { object: 'tracking_link', url: link.url, expiresAt: link.expiresAt.toString() };
  }

  @Post('sandbox/deliveries/:id/advance')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Sandbox only: move a delivery one simulated courier step (scope deliveries:write)',
    description:
      '`{ step: "next" }` (default) or `{ step: "fail" }` once picked up. Webhooks fire as for a ' +
      'real courier. 403 `api.sandbox-only` in a live Market.',
  })
  async advance(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'deliveries:write');
    const deliveryId = deliveryIdOf(id);
    const { step } = parsed(() => advanceBody.parse(body ?? {}));
    return presentDelivery(answer(await this.simulateStep.execute(context, { deliveryId, step })));
  }

  @Get('webhook-events')
  @ReadsSession()
  @ApiOperation({ summary: 'The event types a webhook endpoint may receive' })
  async events(@Call() context: CallContext, @Res({ passthrough: true }) res: Response) {
    await this.admit(context, res, 'webhooks:read');
    return { object: 'list', data: WEBHOOK_EVENT_TYPES.map((type) => ({ type })) };
  }

  @Get('webhook-endpoints')
  @ReadsSession()
  @ApiOperation({
    summary: "The merchant's webhook endpoints, without secrets (scope webhooks:read)",
  })
  async webhooks(@Call() context: CallContext, @Res({ passthrough: true }) res: Response) {
    await this.admit(context, res, 'webhooks:read');
    const subscriptions = answer(await this.listWebhooks.execute(context, {}));
    return { object: 'list', data: subscriptions.map(presentWebhook) };
  }

  @Post('webhook-endpoints')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Add a webhook endpoint (scope webhooks:write); answers its signing secret once',
    description:
      'Public HTTPS only (checked again at every send). A Market may limit the hosts ' +
      '(422 `webhook.host-not-allowed`).',
  })
  async addWebhook(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const access = await this.admit(context, res, 'webhooks:write');
    const input = parsed(() => webhookBody.parse(body));
    let host: string;
    try {
      host = new URL(input.url).hostname;
    } catch {
      throw refuse(400, 'webhook-url.invalid');
    }
    if (!webhookHostAllowed(host, access.webhookHosts)) {
      throw refuse(422, 'webhook.host-not-allowed');
    }
    return withSecret(answer(await this.subscribe.execute(context, input)));
  }

  @Put('webhook-endpoints/:id/event-types')
  @ReadsSession()
  @ApiOperation({ summary: 'Change the events of a webhook endpoint (scope webhooks:write)' })
  async eventTypes(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'webhooks:write');
    const subscriptionId = subscriptionIdOf(id);
    const { eventTypes } = parsed(() => eventTypesBody.parse(body));
    return presentWebhook(
      answer(await this.changeEventTypes.execute(context, { subscriptionId, eventTypes })),
    );
  }

  @Post('webhook-endpoints/:id/rotate-secret')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Rotate the signing secret; answers the new one once (scope webhooks:write)',
  })
  async rotate(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'webhooks:write');
    const subscriptionId = subscriptionIdOf(id);
    return withSecret(answer(await this.rotateSecret.execute(context, { subscriptionId })));
  }

  @Post('webhook-endpoints/:id/disable')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Disable a webhook endpoint (scope webhooks:write)' })
  async disable(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.admit(context, res, 'webhooks:write');
    const subscriptionId = subscriptionIdOf(id);
    return presentWebhook(answer(await this.disableWebhook.execute(context, { subscriptionId })));
  }
}

import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  eventTypesBody,
  presentWebhook,
  webhookBody,
  webhookHostAllowed,
} from '../../merchant-api';
import {
  ChangeWebhookEventTypes,
  DisableWebhookSubscription,
  ListWebhookSubscriptions,
  RotateWebhookSecret,
  SubscribeToWebhooks,
  type SubscriptionWithSecret,
} from '../../notifications';
import { answer, fail, parsed, requireFeature } from './portal-http';

function idOf(raw: string): string {
  const id = parseId(raw.toLowerCase());
  if (!id.ok) throw fail(404, 'webhook-subscription.not-found');
  return id.value;
}

const withSecret = ({ subscription, secret }: SubscriptionWithSecret) => ({
  ...presentWebhook(subscription),
  secret,
});

/** The store's webhook endpoints (package 106): notifications' use cases for a portal session. */
@ApiTags('merchant-portal')
@RoutePopulation('merchant-user')
@Controller('merchant-portal/webhooks')
export class PortalWebhooksController {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly subscribe: SubscribeToWebhooks,
    private readonly list: ListWebhookSubscriptions,
    private readonly changeEventTypes: ChangeWebhookEventTypes,
    private readonly rotateSecret: RotateWebhookSecret,
    private readonly disableWebhook: DisableWebhookSubscription,
  ) {}

  @Get()
  @ReadsSession()
  @ApiOperation({ summary: "The store's webhook endpoints, without secrets" })
  async webhooks(@Call() context: CallContext) {
    requireFeature(this.markets, context, 'webhooks');
    const subscriptions = answer(await this.list.execute(context, {}));
    return { items: subscriptions.map(presentWebhook) };
  }

  @Post()
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({ summary: 'Add an HTTPS endpoint; its signing secret is answered once' })
  async add(@Call() context: CallContext, @Body() body: unknown) {
    requireFeature(this.markets, context, 'webhooks');
    const input = parsed(() => webhookBody.parse(body));
    let host: string;
    try {
      host = new URL(input.url).hostname;
    } catch {
      throw fail(400, 'webhook-url.invalid');
    }
    const allowed = this.markets.get(context.market.marketId).merchantApi?.webhookHosts ?? [];
    if (!webhookHostAllowed(host, allowed)) throw fail(422, 'webhook.host-not-allowed');
    return withSecret(answer(await this.subscribe.execute(context, input)));
  }

  @Put(':id/event-types')
  @ReadsSession()
  @ApiOperation({ summary: 'Change the events of an endpoint' })
  async eventTypes(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    requireFeature(this.markets, context, 'webhooks');
    const subscriptionId = idOf(id);
    const { eventTypes } = parsed(() => eventTypesBody.parse(body));
    return presentWebhook(
      answer(await this.changeEventTypes.execute(context, { subscriptionId, eventTypes })),
    );
  }

  @Post(':id/rotate-secret')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'A new signing secret, answered once' })
  async rotate(@Call() context: CallContext, @Param('id') id: string) {
    requireFeature(this.markets, context, 'webhooks');
    const subscriptionId = idOf(id);
    return withSecret(answer(await this.rotateSecret.execute(context, { subscriptionId })));
  }

  @Post(':id/disable')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Disable an endpoint' })
  async disable(@Call() context: CallContext, @Param('id') id: string) {
    // Disabling stays possible when the feature is switched off.
    const subscriptionId = idOf(id);
    return presentWebhook(answer(await this.disableWebhook.execute(context, { subscriptionId })));
  }
}

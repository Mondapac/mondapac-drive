import { Controller, Headers, HttpCode, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { ReceiveNetSale } from '../application/use-cases/sales.use-case';
import { answer, fail } from './agents-http';

/**
 * The marketplace's net-sales feed (`marketplace.shop-net-sales.v1`), signed like Drive's own
 * webhooks: `Drive-Timestamp`, `Drive-Signature: v1=<hex>` (HMAC-SHA256 over `<ts>.<raw body>`
 * with `AGENTS_SALES_WEBHOOK_SECRET`), `Drive-Event-Id`, 300 s window. No caller identity: the
 * signature over the raw body is the authentication, and the body is read only once it holds.
 * The Market comes from `x-market-id` as for every server-to-server call. 200 `{ recorded }`
 * (false: seen before with the same content). Not in the public API description.
 */
@ApiExcludeController()
// Anonymous: no @ReadsSession. Server to server: the merchant population's origin rule lets a
// request without Origin or Sec-Fetch-Site through.
@RoutePopulation('merchant')
@Controller('agents/webhooks')
export class NetSalesWebhookController {
  constructor(private readonly receive: ReceiveNetSale) {}

  @Post('net-sales')
  @HttpCode(200)
  async netSales(
    @Call() context: CallContext,
    @Req() request: RawBodyRequest<Request>,
    @Headers('drive-timestamp') timestamp: string | undefined,
    @Headers('drive-signature') signature: string | undefined,
    @Headers('drive-event-id') eventId: string | undefined,
  ): Promise<{ readonly recorded: boolean }> {
    const rawBody = request.rawBody;
    if (rawBody === undefined) throw fail(400, 'validation.failed');
    const recorded = answer(
      await this.receive.execute(context, {
        rawBody,
        ...(timestamp === undefined ? {} : { timestamp }),
        ...(signature === undefined ? {} : { signature }),
        ...(eventId === undefined ? {} : { eventId }),
      }),
    );
    return { recorded: recorded.recorded };
  }
}

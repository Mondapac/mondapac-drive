import {
  Controller,
  Headers,
  HttpCode,
  HttpException,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { GATEWAY_IDS, type GatewayId } from '../../../platform/payments/payment-gateway';
import { HandlePaymentWebhook } from '../application/use-cases/charges.use-case';

/** The signature headers a gateway may send; nothing else of the request is read. */
const SIGNATURE_HEADERS = [
  'stripe-signature',
  'x-square-hmacsha256-signature',
  'x-fake-signature',
] as const;

/**
 * The payment gateways' webhooks for merchant charges (package 105), one URL per Market and
 * gateway: `/payments/<MARKET>/webhooks/<gateway>`. No caller identity: the signature over the
 * raw body is the authentication (configure-app keeps the raw bytes, 512 KiB on this path
 * only). 200 for an event applied, ignored or seen before; 400 for a bad signature or body; 503
 * when the gateway must send it again. Not in the public API description.
 */
@ApiExcludeController()
@MarketFromPath()
// Anonymous server to server, like payouts' provider webhook: the merchant population's origin
// rule lets a request without Origin through.
@RoutePopulation('merchant')
@Controller('payments/:market/webhooks')
export class PaymentWebhookController {
  constructor(private readonly webhook: HandlePaymentWebhook) {}

  @Post(':gateway')
  @HttpCode(200)
  async receive(
    @Call() context: CallContext,
    @Param('gateway') gateway: string,
    @Req() request: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ): Promise<{ readonly received: true }> {
    if (!(GATEWAY_IDS as readonly string[]).includes(gateway))
      throw refused(404, 'payments.unknown-gateway');
    const rawBody = request.rawBody;
    if (rawBody === undefined) throw refused(400, 'payments.webhook-payload-invalid');
    const signatures: Record<string, string | undefined> = {};
    for (const name of SIGNATURE_HEADERS) {
      const value = headers[name];
      signatures[name] = typeof value === 'string' ? value : undefined;
    }
    const result = await this.webhook.execute(context, {
      gateway: gateway as GatewayId,
      rawBody,
      headers: signatures,
    });
    if (!result.ok) {
      const { code } = result.error;
      if (code === 'payments.webhook-retry-later') throw refused(503, code);
      throw code.startsWith('payments.webhook-') ? refused(400, code) : refused(422, code);
    }
    return { received: true };
  }
}

function refused(status: number, code: string): HttpException {
  return new HttpException({ statusCode: status, code }, status);
}

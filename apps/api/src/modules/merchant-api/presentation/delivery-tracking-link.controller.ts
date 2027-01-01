import { Controller, HttpCode, HttpException, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext, type Id } from '@mondapac-drive/shared-kernel';
import { RequiresApiScope } from '../../../platform/api-key-policy';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { IssueDeliveryTrackingLink } from '../application/use-cases/tracking-link.use-case';

/** The status of each refusal; any other code is a broken rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'delivery.not-found': 404,
  'tracking.delivery-not-found': 404,
  'tracking.ended': 409,
  'tracking.page-unknown': 503,
  ...ACCESS_DENIED_STATUS,
});

function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** A path id: a malformed one answers as a missing delivery. */
function deliveryIdOf(raw: string): Id<'Delivery'> {
  const parsedId = parseId<'Delivery'>(raw);
  if (!parsedId.ok) throw fail(404, 'delivery.not-found');
  return parsedId.value;
}

/**
 * The recipient tracking link on the older merchant routes (`/delivery`, package 109), for the
 * marketplace: the same use case as the public API's `POST /v1/deliveries/:id/tracking-link`,
 * answered in the older routes' shape (`{url, expiresAt}`, refusals `{statusCode, code}`). A new
 * link each call, valid for the Market's tracking-link lifetime; another merchant's delivery
 * answers 404 as a missing one.
 */
@ApiTags('delivery')
@ApiBearerAuth()
@RoutePopulation('merchant')
@Controller('delivery')
export class MerchantDeliveryTrackingLinkController {
  constructor(private readonly trackingLink: IssueDeliveryTrackingLink) {}

  @Post('deliveries/:id/tracking-link')
  @HttpCode(201)
  @RequiresApiScope('deliveries:write')
  @ReadsSession()
  @ApiOperation({
    summary: "Issue a recipient tracking link for one of the merchant's deliveries",
    description:
      "A new link each call. 404 `delivery.not-found` for an unknown or another merchant's " +
      'delivery, 409 `tracking.ended` once the delivery has ended, 503 `tracking.page-unknown` ' +
      'when the Market has no tracking page.',
  })
  async issue(@Call() context: CallContext, @Param('id') id: string) {
    const deliveryId = deliveryIdOf(id);
    const link = await this.trackingLink.execute(context, { deliveryId });
    if (!link.ok) {
      const { code } = link.error;
      const message = 'message' in link.error ? link.error.message : undefined;
      throw fail(STATUS[code] ?? 422, code, message === undefined ? undefined : { message });
    }
    return { url: link.value.url, expiresAt: link.value.expiresAt.toString() };
  }
}

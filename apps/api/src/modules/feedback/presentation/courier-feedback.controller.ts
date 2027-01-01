import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RateStop, ViewCourierFeedback } from '../application/use-cases/courier.use-case';
import type * as Wire from '../contracts/http';
import { answer, parsed, pathId } from './feedback-http';
import { ownRatingBody } from './feedback-presenter';
import { courierRatingBody } from './feedback.schemas';

/**
 * The courier app's feedback on a job (handoff 95; the courier's bearer session): the recipient's
 * instructions while the courier carries it, and the courier's ratings of the pickup and the
 * drop-off. Only the delivery's own courier; another's answers 404.
 */
@ApiTags('feedback')
@RoutePopulation('courier')
@Controller('feedback/courier/deliveries')
export class CourierFeedbackController {
  constructor(
    private readonly view: ViewCourierFeedback,
    private readonly rateStop: RateStop,
  ) {}

  @Get(':deliveryId')
  @ReadsSession()
  @ApiOperation({ summary: "The recipient's wishes and the courier's own ratings of a job" })
  async read(
    @Call() context: CallContext,
    @Param('deliveryId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.CourierFeedback> {
    const deliveryId = pathId<'Delivery'>(raw, 'feedback.delivery-not-found');
    const view = await answer(() => this.view.execute(context, { deliveryId }));
    res.setHeader('Cache-Control', 'no-store');
    return {
      ...view,
      pickup: view.pickup === null ? null : ownRatingBody(view.pickup),
      dropoff: view.dropoff === null ? null : ownRatingBody(view.dropoff),
    };
  }

  @Post(':deliveryId/ratings')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Rate the pickup (the seller’s readiness) or the drop-off, once each',
    description:
      'The pickup once the courier has the parcel, the drop-off once the delivery ended, within ' +
      'the Market’s days. Ratings go to the seller scorecard and a review list; never to an ' +
      'automatic action.',
  })
  async rate(
    @Call() context: CallContext,
    @Param('deliveryId') raw: string,
    @Body() body: unknown,
  ): Promise<Wire.OwnRating> {
    const deliveryId = pathId<'Delivery'>(raw, 'feedback.delivery-not-found');
    const input = parsed(courierRatingBody, body);
    return ownRatingBody(
      await answer(() => this.rateStop.execute(context, { ...input, deliveryId })),
    );
  }
}

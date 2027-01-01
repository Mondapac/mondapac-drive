import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  CloseProblem,
  CloseRequest,
  CloseReview,
  ListProblems,
  ListRatings,
  ListRequests,
  ListTips,
  ViewDeliveryFeedback,
  ViewRatingSummary,
} from '../application/use-cases/admin.use-case';
import type * as Wire from '../contracts/http';
import { answer, parsed, pathId } from './feedback-http';
import {
  preferenceBody,
  problemBody,
  ratingBody,
  requestBody,
  tipBody,
} from './feedback-presenter';
import {
  noteBody,
  outcomeBody,
  pageQuery,
  ratingsQuery,
  statusQuery,
  summaryQuery,
} from './feedback.schemas';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

const page = <T, W>(
  found: { readonly items: readonly T[]; readonly total: number },
  body: (item: T) => W,
) => ({
  items: found.items.map(body),
  total: found.total,
});

/**
 * The panel's feedback (handoff 95; the admin session cookie): ratings and the review list of
 * low scores, a summary per courier and per seller, problem reports, requests for a new window,
 * tips, and one delivery's feedback. Reads are `no-store`. Closing is audited. A low rating is
 * for a person to look at: nothing here acts on a courier (Fair Work).
 */
@ApiTags('feedback')
@RoutePopulation('admin')
@Controller('feedback/admin')
export class AdminFeedbackController {
  constructor(
    private readonly listRatings: ListRatings,
    private readonly closeReview: CloseReview,
    private readonly summary: ViewRatingSummary,
    private readonly listProblems: ListProblems,
    private readonly closeProblem: CloseProblem,
    private readonly listRequests: ListRequests,
    private readonly closeRequest: CloseRequest,
    private readonly listTips: ListTips,
    private readonly deliveryFeedback: ViewDeliveryFeedback,
  ) {}

  @Get('ratings')
  @ReadsSession()
  @ApiOperation({
    summary: 'Ratings, newest first; `?review=open` is the review list of low scores',
  })
  async ratings(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.Page<Wire.Rating>> {
    const { review, courier, ...rest } = parsed(ratingsQuery, query);
    const found = await answer(() =>
      this.listRatings.execute(context, {
        ...rest,
        ...(review === undefined ? {} : { reviewStatus: review }),
        ...(courier === undefined ? {} : { courierId: courier }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return page(found, ratingBody);
  }

  @Post('ratings/:ratingId/close-review')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Close the review of a low rating, with a note (audited)' })
  async close(
    @Call() context: CallContext,
    @Param('ratingId') raw: string,
    @Body() body: unknown,
  ): Promise<Wire.Rating> {
    const ratingId = pathId<'Rating'>(raw, 'feedback.rating-not-found');
    const { note } = parsed(noteBody, body);
    return ratingBody(
      await answer(() =>
        this.closeReview.execute(context, { ratingId, ...(note === undefined ? {} : { note }) }),
      ),
    );
  }

  @Get('summary')
  @ReadsSession()
  @ApiOperation({
    summary: 'The ratings of the last 7, 30 or 90 days: per target, courier, seller and tag',
    description:
      'Sellers carry the couriers’ pickup ratings: the seller scorecard’s pickup rating.',
  })
  async ratingSummary(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.RatingSummary> {
    const { days } = parsed(summaryQuery, query);
    const view = await answer(() => this.summary.execute(context, { days }));
    res.setHeader('Cache-Control', 'no-store');
    return view;
  }

  @Get('problems')
  @ReadsSession()
  @ApiOperation({ summary: 'Problems recipients reported on the tracking page, newest first' })
  async problems(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.Page<Wire.Problem>> {
    const input = parsed(statusQuery(['open', 'closed'] as const), query);
    const found = await answer(() => this.listProblems.execute(context, input));
    res.setHeader('Cache-Control', 'no-store');
    return page(found, problemBody);
  }

  @Post('problems/:problemId/close')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Close a problem report, with a note (audited)' })
  async closeOne(
    @Call() context: CallContext,
    @Param('problemId') raw: string,
    @Body() body: unknown,
  ): Promise<Wire.Problem> {
    const problemId = pathId<'Problem'>(raw, 'feedback.problem-not-found');
    const { note } = parsed(noteBody, body);
    return problemBody(
      await answer(() =>
        this.closeProblem.execute(context, { problemId, ...(note === undefined ? {} : { note }) }),
      ),
    );
  }

  @Get('requests')
  @ReadsSession()
  @ApiOperation({ summary: 'Requests for a new window (reschedule, redelivery), newest first' })
  async requests(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.Page<Wire.WindowRequest>> {
    const input = parsed(statusQuery(['sent', 'done', 'declined'] as const), query);
    const found = await answer(() => this.listRequests.execute(context, input));
    res.setHeader('Cache-Control', 'no-store');
    return page(found, requestBody);
  }

  @Post('requests/:requestId/close')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Record what became of a request: done or declined (audited)' })
  async closeWindow(
    @Call() context: CallContext,
    @Param('requestId') raw: string,
    @Body() body: unknown,
  ): Promise<Wire.WindowRequest> {
    const requestId = pathId<'FeedbackRequest'>(raw, 'feedback.request-not-found');
    const { outcome } = parsed(outcomeBody, body);
    return requestBody(
      await answer(() => this.closeRequest.execute(context, { requestId, outcome })),
    );
  }

  @Get('tips')
  @ReadsSession()
  @ApiOperation({ summary: 'Tips for couriers, newest first' })
  async tips(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.Page<Wire.Tip>> {
    const input = parsed(pageQuery, query);
    const found = await answer(() => this.listTips.execute(context, input));
    res.setHeader('Cache-Control', 'no-store');
    return page(found, tipBody);
  }

  @Get('deliveries/:deliveryId')
  @ReadsSession()
  @ApiOperation({
    summary: 'Everything said about one delivery: wishes, ratings, problems, requests, tips',
  })
  async delivery(
    @Call() context: CallContext,
    @Param('deliveryId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.DeliveryFeedback> {
    const deliveryId = pathId<'Delivery'>(raw, 'feedback.delivery-not-found');
    const view = await answer(() => this.deliveryFeedback.execute(context, { deliveryId }));
    res.setHeader('Cache-Control', 'no-store');
    return {
      preference: view.preference === null ? null : preferenceBody(view.preference),
      ratings: view.ratings.map(ratingBody),
      problems: view.problems.map(problemBody),
      requests: view.requests.map(requestBody),
      tips: view.tips.map(tipBody),
    };
  }
}

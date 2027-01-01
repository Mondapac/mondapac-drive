import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import {
  ChangeRecipientPreferences,
  RateDelivery,
  ReportDeliveryProblem,
  RequestNewWindow,
  StartTip,
  ViewRecipientFeedback,
  ViewRecipientProofPhoto,
} from '../application/use-cases/recipient.use-case';
import type * as Wire from '../contracts/http';
import { answer, browserLanguages, checkedToken, parsed } from './feedback-http';
import { ownRatingBody, preferenceBody, recipientBody } from './feedback-presenter';
import {
  languageQuery,
  preferencesBody,
  problemBody,
  recipientRatingBody,
  requestBody,
  tipBody,
} from './feedback.schemas';

/**
 * The recipient's feedback on the tracking page (handoff 95). No login: the tracking link's token
 * is the credential, and the page's server relays it (never a cookie). An unknown, a malformed
 * and an expired link answer one 404. Each action is a Market setting (Settings > Tracking page).
 */
@ApiTags('feedback')
// Anonymous: no @ReadsSession. The population is the merchant's, as for the tracking link.
@RoutePopulation('merchant')
@Controller('feedback/links')
export class RecipientFeedbackController {
  constructor(
    private readonly view: ViewRecipientFeedback,
    private readonly changePreferences: ChangeRecipientPreferences,
    private readonly requestWindow: RequestNewWindow,
    private readonly rateDelivery: RateDelivery,
    private readonly reportProblem: ReportDeliveryProblem,
    private readonly startTip: StartTip,
    private readonly viewPhoto: ViewRecipientProofPhoto,
  ) {}

  @Get(':token')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @ApiOperation({
    summary: 'What the tracking page offers the recipient: actions, windows, rating, tip',
    description:
      'The language is `?lang=` if the Market has it, else the booking’s recipient language, ' +
      'else `Accept-Language`, else the Market’s first page language.',
  })
  async read(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Query() query: unknown,
    @Headers('accept-language') accept: string | undefined,
  ): Promise<Wire.RecipientFeedback> {
    const { lang } = parsed(languageQuery, query);
    const view = await answer(() =>
      this.view.execute(context, {
        token: checkedToken(token),
        ...(lang === undefined ? {} : { language: lang }),
        browserLanguages: browserLanguages(accept),
      }),
    );
    return recipientBody(view);
  }

  @Put(':token/preferences')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Delivery instructions, a safe place and leave-at-door or hand-to-me',
    description:
      'While the delivery runs, before the courier is at the door; a capped number of changes.',
  })
  async preferences(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Body() body: unknown,
  ): Promise<Wire.PreferenceView> {
    const valid = checkedToken(token);
    const change = parsed(preferencesBody, body);
    return preferenceBody(
      await answer(() => this.changePreferences.execute(context, { ...change, token: valid })),
    );
  }

  @Post(':token/requests')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Ask for a new window: reschedule before pickup, redelivery after a failure',
    description:
      'The window must be one the view offers. Sent to the merchant as the ' +
      '`delivery.recipient-request` webhook; the merchant or an operator acts on it.',
  })
  async request(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Body() body: unknown,
  ) {
    const valid = checkedToken(token);
    const input = parsed(requestBody, body);
    const request = await answer(() =>
      this.requestWindow.execute(context, { ...input, token: valid }),
    );
    return {
      kind: request.kind,
      status: request.status,
      windowStart: request.windowStart.toString(),
      windowEnd: request.windowEnd.toString(),
    };
  }

  @Post(':token/rating')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Rate the delivery 1 to 5, with tags and a comment (once)' })
  async rate(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Body() body: unknown,
  ): Promise<Wire.OwnRating> {
    const valid = checkedToken(token);
    const input = parsed(recipientRatingBody, body);
    return ownRatingBody(
      await answer(() => this.rateDelivery.execute(context, { ...input, token: valid })),
    );
  }

  @Post(':token/problems')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Report a problem with the delivery' })
  async problem(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Body() body: unknown,
  ) {
    const valid = checkedToken(token);
    const input = parsed(problemBody, body);
    const reported = await answer(() =>
      this.reportProblem.execute(context, { ...input, token: valid }),
    );
    return { type: reported.type };
  }

  @Post(':token/tips')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Tip the courier: a payment page of the gateway',
    description:
      'All of it goes to the courier. 503 `feedback.tip-unavailable` until a payment gateway ' +
      '(handoff 105) is configured for the Market.',
  })
  async tip(@Call() context: CallContext, @Param('token') token: string, @Body() body: unknown) {
    const valid = checkedToken(token);
    const { amount } = parsed(tipBody, body);
    return answer(() => this.startTip.execute(context, { token: valid, amount }));
  }

  @Get(':token/proof-photo')
  @ApiOperation({
    summary: 'The proof photo of the delivered delivery, while the Market shows it',
  })
  async photo(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Res() res: Response,
  ): Promise<void> {
    const valid = checkedToken(token);
    const photo = await answer(() => this.viewPhoto.execute(context, { token: valid }));
    res.setHeader('Content-Type', photo.mediaType);
    res.setHeader('Content-Length', String(photo.bytes.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.status(200).end(photo.bytes);
  }
}

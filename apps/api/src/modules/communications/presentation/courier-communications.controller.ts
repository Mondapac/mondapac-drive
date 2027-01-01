import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  PostCourierMessage,
  ReportCourierMessage,
  RequestCall,
  ViewCourierConversation,
} from '../application/use-cases/courier.use-case';
import type * as Wire from '../contracts/http';
import {
  answer,
  courierPostBody,
  emptyBody,
  languageOf,
  messageWire,
  parsed,
  quickReplyWire,
  reportBody,
  viewQuery,
} from './communications-http';

/** The courier app's chat and masked calls (bearer session): only the courier's own delivery. */
@ApiTags('communications')
@ApiBearerAuth()
@RoutePopulation('courier')
@Controller('communications/courier')
export class CourierCommunicationsController {
  constructor(
    private readonly viewConversation: ViewCourierConversation,
    private readonly postMessage: PostCourierMessage,
    private readonly requestCall: RequestCall,
    private readonly reportMessage: ReportCourierMessage,
  ) {}

  @Get('deliveries/:deliveryId')
  @ReadsSession()
  @ApiOperation({ summary: "A delivery's chat and how it can be called" })
  async view(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Query() query: unknown,
    @Headers('accept-language') accept: string | undefined,
  ): Promise<Wire.CourierConversation> {
    const { lang } = parsed(viewQuery, query);
    const view = answer(
      await this.viewConversation.execute(context, {
        deliveryId,
        language: languageOf(lang, accept),
      }),
    );
    const side = (channel: typeof view.recipient) => ({
      enabled: channel.enabled,
      messages: channel.messages.map((message) => messageWire(message, 'courier')),
    });
    return {
      ...view,
      recipient: side(view.recipient),
      dispatch: side(view.dispatch),
      quickReplies: quickReplyWire(view.quickReplies),
    };
  }

  @Post('deliveries/:deliveryId/messages')
  @ReadsSession()
  @ApiOperation({ summary: 'Write to the recipient or the dispatcher' })
  async post(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
    @Query() query: unknown,
    @Headers('accept-language') accept: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Wire.ChatMessage> {
    // `lang` names the list a quick reply's index is read from, as on the GET.
    const { lang } = parsed(viewQuery, query);
    const input = parsed(courierPostBody, body);
    const message = answer(
      await this.postMessage.execute(context, {
        ...input,
        deliveryId,
        language: languageOf(lang, accept),
      }),
      response,
    );
    return messageWire(message, 'courier');
  }

  @Post('deliveries/:deliveryId/calls')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Call the recipient: a one-time code for the pool number, or a relay',
  })
  async call(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Wire.CallAnswer> {
    parsed(emptyBody, body);
    return answer(await this.requestCall.execute(context, { deliveryId }), response);
  }

  @Post('messages/:messageId/reports')
  @ReadsSession()
  @ApiOperation({ summary: 'Report a message' })
  async report(
    @Call() context: CallContext,
    @Param('messageId') messageId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Wire.ReportAnswer> {
    const { reason } = parsed(reportBody, body);
    return answer(await this.reportMessage.execute(context, { messageId, reason }), response);
  }
}

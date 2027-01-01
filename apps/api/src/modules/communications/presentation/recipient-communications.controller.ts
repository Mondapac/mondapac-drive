import { Body, Controller, Get, Header, Headers, Param, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import {
  PostRecipientMessage,
  ReportRecipientMessage,
  ViewRecipientChat,
} from '../application/use-cases/recipient.use-case';
import type * as Wire from '../contracts/http';
import {
  answer,
  fail,
  languageOf,
  messageWire,
  parsed,
  quickReplyWire,
  recipientPostBody,
  reportBody,
  viewQuery,
} from './communications-http';

/** The shape of a tracking token; anything else names no link. */
const TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

function checked(token: string): string {
  if (!TOKEN.test(token)) throw fail(404, 'communications.link-unavailable');
  return token;
}

/**
 * The recipient's chat on the tracking page. No login: the tracking-link token is the
 * credential, and the page's server relays it. Read and write of one delivery's recipient channel.
 */
@ApiTags('communications')
// Anonymous: no @ReadsSession. The population is the merchant's, as for the tracking link.
@RoutePopulation('merchant')
@Controller('communications/links')
export class RecipientCommunicationsController {
  constructor(
    private readonly viewChat: ViewRecipientChat,
    private readonly postMessage: PostRecipientMessage,
    private readonly reportMessage: ReportRecipientMessage,
  ) {}

  @Get(':token/chat')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @ApiOperation({ summary: "The recipient's chat of a tracking link" })
  async view(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Query() query: unknown,
    @Headers('accept-language') accept: string | undefined,
  ): Promise<Wire.RecipientChat> {
    const { lang } = parsed(viewQuery, query);
    const view = answer(
      await this.viewChat.execute(context, {
        token: checked(token),
        language: languageOf(lang, accept),
      }),
    );
    return {
      ...view,
      messages: view.messages.map((message) => messageWire(message, 'recipient')),
      quickReplies: quickReplyWire(view.quickReplies),
    };
  }

  @Post(':token/chat')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Write to the courier from the tracking page' })
  async post(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Body() body: unknown,
    @Query() query: unknown,
    @Headers('accept-language') accept: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Wire.ChatMessage> {
    const valid = checked(token);
    const { lang } = parsed(viewQuery, query);
    const input = parsed(recipientPostBody, body);
    const message = answer(
      await this.postMessage.execute(context, {
        ...input,
        token: valid,
        language: languageOf(lang, accept),
      }),
      response,
    );
    return messageWire(message, 'recipient');
  }

  @Post(':token/chat/:messageId/reports')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Report a message from the tracking page' })
  async report(
    @Call() context: CallContext,
    @Param('token') token: string,
    @Param('messageId') messageId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Wire.ReportAnswer> {
    const valid = checked(token);
    const { reason } = parsed(reportBody, body);
    return answer(
      await this.reportMessage.execute(context, { token: valid, messageId, reason }),
      response,
    );
  }
}

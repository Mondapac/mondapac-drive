import { Body, Controller, Header, Headers, HttpCode, Post, Query, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Request } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { MarketFromPath } from '../../../platform/http/market-from-path.decorator';
import {
  AnswerVoiceCall,
  EnterCallCode,
  ReceiveInboundSms,
  RecordCallStatus,
  type WebhookInput,
} from '../application/use-cases/webhooks.use-case';
import { answer } from './communications-http';
import { EMPTY_TWIML, twimlOf } from './twiml';

/**
 * Twilio's webhooks, one URL per Market: `/communications/<MARKET>/twilio/*`. The provider sends
 * no `x-market-id`, so the Market comes from the path. No caller identity: `X-Twilio-Signature`
 * over the public URL and the form fields is the authentication. Not in the public API
 * description.
 */
@ApiExcludeController()
@MarketFromPath()
// Anonymous and server to server: the merchant population's origin rule lets it through.
@RoutePopulation('merchant')
@Controller('communications/:market/twilio')
export class TwilioWebhookController {
  constructor(
    private readonly answerVoice: AnswerVoiceCall,
    private readonly enterCode: EnterCallCode,
    private readonly callStatus: RecordCallStatus,
    private readonly inboundSms: ReceiveInboundSms,
  ) {}

  @Post('voice')
  @HttpCode(200)
  @Header('Content-Type', 'text/xml; charset=utf-8')
  async voice(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
    @Headers('x-twilio-signature') signature: string | undefined,
  ): Promise<string> {
    const reply = answer(
      await this.answerVoice.execute(context, inputOf(request, body, signature)),
    );
    return twimlOf(reply, baseOf(context));
  }

  @Post('voice/code')
  @HttpCode(200)
  @Header('Content-Type', 'text/xml; charset=utf-8')
  async code(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
    @Query('try') attempt: string | undefined,
    @Headers('x-twilio-signature') signature: string | undefined,
  ): Promise<string> {
    const tried = Number(attempt);
    const reply = answer(
      await this.enterCode.execute(context, {
        ...inputOf(request, body, signature),
        attempt: Number.isInteger(tried) && tried >= 1 ? tried : 1,
      }),
    );
    return twimlOf(reply, baseOf(context));
  }

  @Post('voice/status')
  @HttpCode(200)
  @Header('Content-Type', 'text/xml; charset=utf-8')
  async status(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
    @Query('call') callId: string | undefined,
    @Headers('x-twilio-signature') signature: string | undefined,
  ): Promise<string> {
    const reply = answer(
      await this.callStatus.execute(context, {
        ...inputOf(request, body, signature),
        callId: callId ?? '',
      }),
    );
    return twimlOf(reply, baseOf(context));
  }

  @Post('sms')
  @HttpCode(200)
  @Header('Content-Type', 'text/xml; charset=utf-8')
  async sms(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
    @Headers('x-twilio-signature') signature: string | undefined,
  ): Promise<string> {
    answer(await this.inboundSms.execute(context, inputOf(request, body, signature)));
    return EMPTY_TWIML;
  }
}

const baseOf = (context: CallContext): string =>
  `/communications/${context.market.marketId}/twilio`;

/** The signed parts of a request: its path and query as received, and its form fields. */
function inputOf(request: Request, body: unknown, signature: string | undefined): WebhookInput {
  const fields = typeof body === 'object' && body !== null ? Object.entries(body) : [];
  return {
    pathAndQuery: request.originalUrl,
    params: Object.fromEntries(
      fields.filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    ),
    signature,
  };
}

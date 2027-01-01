import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CopilotStatus } from '../application/use-cases/copilot-status.use-case';
import { DeliverySummary } from '../application/use-cases/delivery-summary.use-case';
import { HelpPreview } from '../application/use-cases/help-preview.use-case';
import { ReplyDraft } from '../application/use-cases/reply-draft.use-case';
import { answer, deliveryIdOf, HELP_BODY_SCHEMA, helpQueryOf, replyBodyOf } from './assistant-http';

const SUGGESTION =
  'Only the delivery timeline goes to the model (statuses and minutes, suburbs, vehicle, targets, ' +
  'reason codes). A labelled suggestion, never stored, changes nothing. 503 ai.not-available; ' +
  '502 ai.failed.';

/** The support copilot and the help preview for operators (the admin session cookie). */
@ApiTags('assistant')
@RoutePopulation('admin')
@Controller('assistant/admin')
export class AdminAssistantController {
  constructor(
    private readonly preview: HelpPreview,
    private readonly status: CopilotStatus,
    private readonly summary: DeliverySummary,
    private readonly reply: ReplyDraft,
  ) {}

  // A POST like the courier route: the question stays out of URLs and logs.
  @Post('help-preview')
  @HttpCode(200)
  @ReadsSession()
  @ApiBody({ schema: HELP_BODY_SCHEMA })
  @ApiOperation({ summary: 'The courier help as couriers would see it, also while it is off' })
  async helpPreview(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(await this.preview.execute(context, helpQueryOf(body, res)), res);
  }

  @Get('copilot/status')
  @ReadsSession()
  @ApiOperation({ summary: 'Which copilot buttons may be offered now' })
  async copilotStatus(@Call() context: CallContext, @Res({ passthrough: true }) res: Response) {
    return answer(await this.status.execute(context, {}), res);
  }

  @Post('deliveries/:deliveryId/summary')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'An AI summary of one delivery', description: SUGGESTION })
  async deliverySummary(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.summary.execute(context, { deliveryId: deliveryIdOf(deliveryId) });
    return { ...answer(result, res), label: 'ai-suggestion' };
  }

  @Post('deliveries/:deliveryId/reply-draft')
  @HttpCode(200)
  @ReadsSession()
  @ApiBody({
    schema: {
      type: 'object',
      required: ['audience', 'language'],
      properties: {
        audience: { type: 'string', enum: ['merchant', 'recipient'] },
        language: { type: 'string', description: 'One of copilot.replyLanguages' },
      },
    },
  })
  @ApiOperation({
    summary: 'An AI draft reply to the merchant or the recipient',
    description: SUGGESTION,
  })
  async replyDraft(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const id = deliveryIdOf(deliveryId);
    const request = { deliveryId: id, ...replyBodyOf(body, res) };
    return { ...answer(await this.reply.execute(context, request), res), label: 'ai-suggestion' };
  }
}

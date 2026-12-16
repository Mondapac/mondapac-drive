import { Controller, Get, HttpCode, HttpException, Param, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  DelayExplanationAvailability,
  ExplainDelay,
  type DelayExplanation,
} from '../application/use-cases/delay-explanation.use-case';

const STATUS: Readonly<Record<string, number>> = {
  ...(ACCESS_DENIED_STATUS as Readonly<Record<string, number>>),
  'delivery.not-found': 404,
  'ai.not-available': 503,
  'ai.failed': 502,
};

function answer<T, R>(
  result: Result<T, { readonly code: string }>,
  res: Response,
  present: (value: T) => R,
): R {
  res.setHeader('Cache-Control', 'no-store');
  if (result.ok) return present(result.value);
  const status = STATUS[result.error.code] ?? 422;
  throw new HttpException({ statusCode: status, code: result.error.code }, status);
}

function deliveryIdOf(raw: string): Id<'Delivery'> {
  const parsedId = parseId<'Delivery'>(raw);
  if (!parsedId.ok) {
    throw new HttpException({ statusCode: 404, code: 'delivery.not-found' }, 404);
  }
  return parsedId.value;
}

/**
 * "Why is this delivery late" on the delivery page (handoff 84) for operators and dispatchers
 * (the admin session cookie). An AI suggestion on a click: never stored, and it changes nothing.
 */
@ApiTags('delivery')
@RoutePopulation('admin')
@Controller('delivery/admin')
export class AdminDeliveryAiController {
  constructor(
    private readonly availability: DelayExplanationAvailability,
    private readonly explainDelay: ExplainDelay,
  ) {}

  @Get('ai/delay-explanation/status')
  @ReadsSession()
  @ApiOperation({
    summary: 'Whether "why is this delivery late" may be offered now (handoff 84)',
    description: 'False while the capability is off, has no usable model or its cap is full.',
  })
  async status(@Call() context: CallContext, @Res({ passthrough: true }) res: Response) {
    return answer(await this.availability.execute(context, {}), res, (value) => value);
  }

  @Post('deliveries/:deliveryId/ai/delay-explanation')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'An AI suggestion: why this delivery is late or at risk (handoff 84)',
    description:
      'Only the timeline goes to the model: statuses and minutes, suburbs, vehicle type, service ' +
      'level targets and reason codes; never a name, phone, address, point, PIN, photo or note. ' +
      'The answer is a labelled suggestion, never stored, and changes nothing. 503 ' +
      'ai.not-available when the capability is off, has no model or its cap is full; 502 ' +
      'ai.failed on a failure.',
  })
  async explain(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.explainDelay.execute(context, {
      deliveryId: deliveryIdOf(deliveryId),
    });
    return answer(result, res, (value: DelayExplanation) => ({ ...value, label: 'ai-suggestion' }));
  }
}

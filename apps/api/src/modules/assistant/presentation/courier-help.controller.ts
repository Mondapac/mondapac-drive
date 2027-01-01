import { Body, Controller, HttpCode, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CourierHelp } from '../application/use-cases/courier-help.use-case';
import { answer, HELP_BODY_SCHEMA, helpQueryOf } from './assistant-http';

/** The courier app's help (`Authorization: Bearer <session token>`). No model is called. */
@ApiTags('assistant')
@ApiBearerAuth()
@RoutePopulation('courier')
@Controller('assistant/courier')
export class CourierHelpController {
  constructor(private readonly help: CourierHelp) {}

  // A POST so that the question is in the body: URLs reach proxy logs.
  @Post('help')
  @HttpCode(200)
  @ReadsSession()
  @ApiBody({ schema: HELP_BODY_SCHEMA })
  @ApiOperation({
    summary: 'Help articles for couriers, all of them or those matching a question (package 103)',
    description:
      'Deterministic keyword search; the question is never stored, logged or sent to a model. ' +
      'enabled false: no articles. 400 assistant.question-too-long or assistant.invalid-input.',
  })
  async view(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(await this.help.execute(context, helpQueryOf(body, res)), res);
  }
}

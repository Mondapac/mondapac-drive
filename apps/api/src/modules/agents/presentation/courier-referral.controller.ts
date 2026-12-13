import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  GetCourierReferral,
  LinkCourierReferral,
} from '../application/use-cases/referrals.use-case';
import type * as Wire from '../contracts/http';
import { answer, linkReferralBody, parsed } from './agents-http';

/**
 * The courier app's side of driver recruiting: while signing up, a driver types the referral
 * code of the agent who recruited them (the courier's bearer session). The courier is always
 * the session's account. Attempts are counted per courier (Market
 * `agents.referralAttemptsPerHour`).
 */
@ApiTags('agents')
@RoutePopulation('courier')
@Controller('agents/courier')
export class CourierReferralController {
  constructor(
    private readonly getReferral: GetCourierReferral,
    private readonly linkReferral: LinkCourierReferral,
  ) {}

  @Get('referral')
  @ReadsSession()
  @ApiOperation({ summary: 'Whether the signed-in driver is linked to an agent' })
  async referral(@Call() context: CallContext): Promise<Wire.CourierReferral> {
    return answer(await this.getReferral.execute(context, {}));
  }

  @Post('referral')
  @ReadsSession()
  @ApiOperation({ summary: 'Link the signed-in driver to the agent of a referral code (audited)' })
  async link(@Call() context: CallContext, @Body() body: unknown): Promise<Wire.CourierReferral> {
    const input = parsed(() => linkReferralBody.parse(body));
    return answer(await this.linkReferral.execute(context, input));
  }
}

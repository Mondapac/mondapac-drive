import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { JoinAsAgent, RedeemCode } from '../application/use-cases/join.use-case';
import {
  MyAgent,
  MyEarnings,
  MyLines,
  MyShops,
  MyStatement,
  MyStatements,
} from '../application/use-cases/me.use-case';
import type * as Wire from '../contracts/http';
import {
  answer,
  defined,
  earningsQuery,
  joinBody,
  lineBody,
  moneyBody,
  myAgentBody,
  myLinesQuery,
  myShopsQuery,
  pageBody,
  pageQuery,
  parsed,
  pathId,
  redeemBody,
  referralBody,
  statementBody,
  statementDetailBody,
} from './agents-http';

/**
 * The agent portal (handoff 56): joining with a verification code (anonymous, rate-limited) and
 * the signed-in agent's own data under `/agents/me` (the agent cookie session, CSRF on unsafe
 * methods). The agent is always the session's account, never an id from the path or body. A
 * suspended agent reads only `GET /agents/me`.
 */
@ApiTags('agents')
@RoutePopulation('agent')
@Controller('agents')
export class AgentPortalController {
  constructor(
    private readonly joinAsAgent: JoinAsAgent,
    private readonly redeemCode: RedeemCode,
    private readonly myAgent: MyAgent,
    private readonly myShops: MyShops,
    private readonly myEarnings: MyEarnings,
    private readonly myStatements: MyStatements,
    private readonly myStatement: MyStatement,
    private readonly myLines: MyLines,
  ) {}

  @Post('join')
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: 'Join as an agent with a verification code (creates the account; signs nothing in)',
  })
  async join(@Call() context: CallContext, @Body() body: unknown): Promise<Wire.AgentJoined> {
    const input = parsed(() => joinBody.parse(body));
    const joined = answer(await this.joinAsAgent.execute(context, defined(input)));
    return { code: 'agents.joined', agentId: joined.agent.id };
  }

  @Post('me/redeem')
  @ReadsSession()
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: 'Redeem a code with a signed-in agent account that is not an agent yet',
  })
  async redeem(@Call() context: CallContext, @Body() body: unknown): Promise<Wire.AgentJoined> {
    const input = parsed(() => redeemBody.parse(body));
    const joined = answer(await this.redeemCode.execute(context, defined(input)));
    return { code: 'agents.joined', agentId: joined.agent.id };
  }

  @Get('me')
  @ReadsSession()
  @ApiOperation({ summary: "The agent's rate, shops and this month's accrual" })
  async me(@Call() context: CallContext): Promise<Wire.MyAgent> {
    return myAgentBody(answer(await this.myAgent.execute(context, {})));
  }

  @Get('me/shops')
  @ReadsSession()
  @ApiOperation({ summary: "The agent's referred shops" })
  async shops(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => myShopsQuery.parse(query));
    const referrals = answer(await this.myShops.execute(context, defined(input)));
    return { items: referrals.map(referralBody) };
  }

  @Get('me/earnings')
  @ReadsSession()
  @ApiOperation({ summary: 'Net sales and commission per month, oldest first (at most 24)' })
  async earnings(
    @Call() context: CallContext,
    @Query() query: unknown,
  ): Promise<{ readonly periods: readonly Wire.EarningsPeriod[] }> {
    const input = parsed(() => earningsQuery.parse(query));
    const periods = answer(await this.myEarnings.execute(context, input));
    return {
      periods: periods.map((period) => ({
        period: period.period,
        netSales: moneyBody(period.netSales),
        commission: moneyBody(period.commission),
        lineCount: period.lineCount,
      })),
    };
  }

  @Get('me/statements')
  @ReadsSession()
  @ApiOperation({ summary: "The agent's statements, newest first" })
  async statements(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => pageQuery.parse(query));
    return pageBody(
      answer(await this.myStatements.execute(context, defined(input))),
      statementBody,
    );
  }

  @Get('me/statements/:statementId')
  @ReadsSession()
  @ApiOperation({ summary: 'One of the agent own statements with its lines' })
  async statement(
    @Call() context: CallContext,
    @Param('statementId') statementId: string,
  ): Promise<Wire.StatementDetail> {
    const id = pathId<'Statement'>(statementId, 'agents.statement-not-found');
    return statementDetailBody(
      answer(await this.myStatement.execute(context, { statementId: id })),
    );
  }

  @Get('me/lines')
  @ReadsSession()
  @ApiOperation({ summary: "The agent's commission lines, by statement or not yet billed" })
  async lines(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => myLinesQuery.parse(query));
    return pageBody(answer(await this.myLines.execute(context, defined(input))), lineBody);
  }
}

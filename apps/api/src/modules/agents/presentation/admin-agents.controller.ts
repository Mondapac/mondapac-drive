import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext, Clock } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { CLOCK } from '../../../platform/clock/clock.module';
import {
  ChangeAgentStatus,
  GetAgent,
  ListAgents,
  SetRate,
} from '../application/use-cases/agents-admin.use-case';
import { IssueCode, ListCodes, RevokeCode } from '../application/use-cases/codes.use-case';
import {
  CreateReferral,
  EndReferral,
  ListReferrals,
  ReassignReferral,
} from '../application/use-cases/referrals.use-case';
import { ImportNetSales } from '../application/use-cases/sales.use-case';
import {
  ClosePeriod,
  GetStatement,
  ListStatements,
  SettleStatement,
} from '../application/use-cases/statements.use-case';
import type * as Wire from '../contracts/http';
import {
  agentsQuery,
  answer,
  approveBody,
  closePeriodBody,
  codeBody,
  codesQuery,
  createReferralBody,
  defined,
  detailBody,
  endReferralBody,
  importBody,
  issueCodeBody,
  markPaidBody,
  pageBody,
  parsed,
  pathId,
  reassignBody,
  referralBody,
  referralsQuery,
  setRateBody,
  statementBody,
  statementDetailBody,
  statementsQuery,
  statusBody,
  summaryBody,
} from './agents-http';

/**
 * The operations panel's agent hub (the admin cookie session, CSRF on unsafe methods): agents
 * and their rates, verification codes, referrals, the net-sales CSV import and statements.
 * Reads need `agents.agent.view`; every write names its own key, the money and code ones
 * protected, all audited (see contracts/permissions.ts and contracts/http.ts).
 */
@ApiTags('agents')
@RoutePopulation('admin')
@Controller('agents/admin')
export class AdminAgentsController {
  constructor(
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly listAgents: ListAgents,
    private readonly getAgent: GetAgent,
    private readonly setRate: SetRate,
    private readonly changeStatus: ChangeAgentStatus,
    private readonly issueCode: IssueCode,
    private readonly listCodes: ListCodes,
    private readonly revokeCode: RevokeCode,
    private readonly createReferral: CreateReferral,
    private readonly reassignReferral: ReassignReferral,
    private readonly endReferral: EndReferral,
    private readonly listReferrals: ListReferrals,
    private readonly importSales: ImportNetSales,
    private readonly closePeriod: ClosePeriod,
    private readonly settle: SettleStatement,
    private readonly listStatements: ListStatements,
    private readonly getStatement: GetStatement,
  ) {}

  // --- agents -----------------------------------------------------------------------------

  @Get('agents')
  @ReadsSession()
  @ApiOperation({ summary: 'Agents, newest first' })
  async agents(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => agentsQuery.parse(query));
    return pageBody(answer(await this.listAgents.execute(context, defined(input))), summaryBody);
  }

  @Get('agents/:agentId')
  @ReadsSession()
  @ApiOperation({ summary: 'One agent with rate history, referrals and recent statements' })
  async agent(@Call() context: CallContext, @Param('agentId') agentId: string) {
    const id = pathId<'Agent'>(agentId, 'agents.agent-not-found');
    return detailBody(answer(await this.getAgent.execute(context, { agentId: id })));
  }

  @Post('agents/:agentId/rate')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: "Set an agent's rate from now or a later instant or day (audited)" })
  async rate(
    @Call() context: CallContext,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ): Promise<Wire.AgentDetail> {
    const id = pathId<'Agent'>(agentId, 'agents.agent-not-found');
    const input = parsed(() => setRateBody.parse(body));
    return detailBody(
      answer(await this.setRate.execute(context, { agentId: id, ...defined(input) })),
    );
  }

  @Post('agents/:agentId/suspend')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Suspend an agent (audited)' })
  async suspend(
    @Call() context: CallContext,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ): Promise<Wire.AgentDetail> {
    return this.moveTo(context, agentId, body, 'suspended');
  }

  @Post('agents/:agentId/reinstate')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Reinstate a suspended agent (audited)' })
  async reinstate(
    @Call() context: CallContext,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ): Promise<Wire.AgentDetail> {
    return this.moveTo(context, agentId, body, 'active');
  }

  private async moveTo(
    context: CallContext,
    agentId: string,
    body: unknown,
    to: 'active' | 'suspended',
  ): Promise<Wire.AgentDetail> {
    const id = pathId<'Agent'>(agentId, 'agents.agent-not-found');
    parsed(() => statusBody.parse(body ?? {}));
    return detailBody(answer(await this.changeStatus.execute(context, { agentId: id, to })));
  }

  // --- verification codes ------------------------------------------------------------------

  @Post('codes')
  @ReadsSession()
  @ApiOperation({ summary: 'Issue a verification code for one email or phone (shown once)' })
  async issue(@Call() context: CallContext, @Body() body: unknown): Promise<Wire.IssuedCode> {
    const input = parsed(() => issueCodeBody.parse(body));
    const issued = answer(await this.issueCode.execute(context, defined(input)));
    return { ...codeBody(issued.stored, this.clock.now()), code: issued.code };
  }

  @Get('codes')
  @ReadsSession()
  @ApiOperation({ summary: 'Verification codes, newest first (never the code itself)' })
  async codes(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => codesQuery.parse(query));
    const page = answer(await this.listCodes.execute(context, defined(input)));
    const now = this.clock.now();
    return pageBody(page, (code) => codeBody(code, now));
  }

  @Post('codes/:codeId/revoke')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Revoke an unused code (audited)' })
  async revoke(
    @Call() context: CallContext,
    @Param('codeId') codeId: string,
  ): Promise<Wire.CodeSummary> {
    const id = pathId<'VerificationCode'>(codeId, 'agents.code-not-found');
    const code = answer(await this.revokeCode.execute(context, { codeId: id }));
    return codeBody(code, this.clock.now());
  }

  // --- referrals ---------------------------------------------------------------------------

  @Post('agents/:agentId/referrals')
  @ReadsSession()
  @ApiOperation({ summary: 'Refer a shop to an agent (one active agent per shop; audited)' })
  async refer(
    @Call() context: CallContext,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ): Promise<Wire.Referral> {
    const id = pathId<'Agent'>(agentId, 'agents.agent-not-found');
    const input = parsed(() => createReferralBody.parse(body));
    return referralBody(
      answer(await this.createReferral.execute(context, { agentId: id, ...defined(input) })),
    );
  }

  @Post('referrals/:referralId/reassign')
  @ReadsSession()
  @ApiOperation({ summary: "Move a shop's referral to another agent from now (audited)" })
  async reassign(
    @Call() context: CallContext,
    @Param('referralId') referralId: string,
    @Body() body: unknown,
  ): Promise<Wire.Referral> {
    const id = pathId<'Referral'>(referralId, 'agents.referral-not-found');
    const input = parsed(() => reassignBody.parse(body));
    return referralBody(
      answer(
        await this.reassignReferral.execute(context, { referralId: id, agentId: input.agentId }),
      ),
    );
  }

  @Post('referrals/:referralId/end')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'End a referral now (audited)' })
  async end(
    @Call() context: CallContext,
    @Param('referralId') referralId: string,
    @Body() body: unknown,
  ): Promise<Wire.Referral> {
    const id = pathId<'Referral'>(referralId, 'agents.referral-not-found');
    parsed(() => endReferralBody.parse(body ?? {}));
    return referralBody(answer(await this.endReferral.execute(context, { referralId: id })));
  }

  @Get('referrals')
  @ReadsSession()
  @ApiOperation({ summary: 'Referrals by shop, agent or state, newest first' })
  async referrals(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => referralsQuery.parse(query));
    return pageBody(
      answer(await this.listReferrals.execute(context, defined(input))),
      referralBody,
    );
  }

  // --- net sales ---------------------------------------------------------------------------

  @Post('sales/import')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Import net-sales facts from CSV text (at most 1000 rows; audited)',
    description: 'Body `{ csv }`; header `id,shopId,orderId,netSalesMinor,currency,occurredAt`.',
  })
  async importCsv(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.SalesImportResult> {
    const input = parsed(() => importBody.parse(body));
    return answer(await this.importSales.execute(context, input));
  }

  // --- statements --------------------------------------------------------------------------

  @Get('statements')
  @ReadsSession()
  @ApiOperation({ summary: 'Statements by status, agent or period, newest first' })
  async statements(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => statementsQuery.parse(query));
    return pageBody(
      answer(await this.listStatements.execute(context, defined(input))),
      statementBody,
    );
  }

  @Get('statements/:statementId')
  @ReadsSession()
  @ApiOperation({ summary: 'One statement with its lines' })
  async statement(
    @Call() context: CallContext,
    @Param('statementId') statementId: string,
  ): Promise<Wire.StatementDetail> {
    const id = pathId<'Statement'>(statementId, 'agents.statement-not-found');
    return statementDetailBody(
      answer(await this.getStatement.execute(context, { statementId: id })),
    );
  }

  @Post('statements/close')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Close an ended month: one statement per agent with unbilled lines' })
  async close(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => closePeriodBody.parse(body));
    return answer(await this.closePeriod.execute(context, input));
  }

  @Post('statements/:statementId/approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Approve an accrued statement (audited)' })
  async approve(
    @Call() context: CallContext,
    @Param('statementId') statementId: string,
    @Body() body: unknown,
  ): Promise<Wire.StatementSummary> {
    const id = pathId<'Statement'>(statementId, 'agents.statement-not-found');
    parsed(() => approveBody.parse(body ?? {}));
    return statementBody(
      answer(await this.settle.execute(context, { statementId: id, to: 'approved' })),
    );
  }

  @Post('statements/:statementId/mark-paid')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Mark an approved statement paid, with the payment reference (audited)',
  })
  async markPaid(
    @Call() context: CallContext,
    @Param('statementId') statementId: string,
    @Body() body: unknown,
  ): Promise<Wire.StatementSummary> {
    const id = pathId<'Statement'>(statementId, 'agents.statement-not-found');
    const input = parsed(() => markPaidBody.parse(body));
    return statementBody(
      answer(
        await this.settle.execute(context, {
          statementId: id,
          to: 'paid',
          paymentReference: input.paymentReference,
        }),
      ),
    );
  }
}

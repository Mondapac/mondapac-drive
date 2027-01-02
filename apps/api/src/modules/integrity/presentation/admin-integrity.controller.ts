import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  DecideCase,
  DecideSuspension,
  GetCase,
  ListCases,
  ShadowSignals,
} from '../application/use-cases/review.use-case';
import type * as Wire from '../contracts/http';
import {
  answer,
  casesQuery,
  decisionBody,
  detailOf,
  parsed,
  signalsQuery,
  signalViewOf,
  summaryOf,
} from './integrity-http';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/**
 * The review queue of fraud and integrity signals (handoff 99), for admins: open cases by score,
 * a case's evidence (audited), a person's decision (audited) and the tuning view of shadow
 * signals. Nothing here suspends or messages a courier: the panel takes fleet's own audited
 * actions with a warn or suspend decision.
 */
@ApiTags('integrity')
@RoutePopulation('admin')
@Controller('integrity/admin')
export class AdminIntegrityController {
  constructor(
    private readonly listCases: ListCases,
    private readonly getCase: GetCase,
    private readonly decideCase: DecideCase,
    private readonly decideSuspension: DecideSuspension,
    private readonly shadowSignals: ShadowSignals,
  ) {}

  @Get('cases')
  @ReadsSession()
  @ApiOperation({ summary: 'Open cases by score, or decided ones newest first' })
  async cases(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.CaseList> {
    const { status, limit } = parsed(() => casesQuery.parse(query));
    const rows = answer(await this.listCases.execute(context, { status, limit }));
    res.setHeader('Cache-Control', 'no-store');
    return { cases: rows.map(summaryOf) };
  }

  @Get('cases/:caseId')
  @ReadsSession()
  @ApiOperation({ summary: 'A case with its signals and evidence (audited)' })
  async case(
    @Call() context: CallContext,
    @Param('caseId') caseId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.CaseDetail> {
    const detail = answer(await this.getCase.execute(context, { caseId }));
    res.setHeader('Cache-Control', 'no-store');
    return detailOf(detail);
  }

  @Post('cases/:caseId/decision')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Decide a case: warn, require photo proof, suspend or dismiss (audited)',
    description:
      "`reason` 3 to 500 characters. `require-photo` makes delivery refuse the courier's PIN " +
      "for the Market's `integrity.photoProofDays`; `suspend` also needs `fleet.courier.decide`. " +
      '409 `integrity.case-state` once decided.',
  })
  async decide(
    @Call() context: CallContext,
    @Param('caseId') caseId: string,
    @Body() body: unknown,
  ): Promise<Wire.CaseSummary> {
    const { decision, reason } = parsed(() => decisionBody.parse(body));
    const input = { caseId, decision, reason };
    const decided =
      decision === 'suspend'
        ? await this.decideSuspension.execute(context, input)
        : await this.decideCase.execute(context, input);
    return summaryOf(answer(decided));
  }

  @Get('signals')
  @ReadsSession()
  @ApiOperation({
    summary: 'Counts of live and shadow signals by kind, and the newest shadow ones',
  })
  async signals(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.SignalTuning> {
    const { days } = parsed(() => signalsQuery.parse(query));
    const view = answer(await this.shadowSignals.execute(context, { days }));
    res.setHeader('Cache-Control', 'no-store');
    return { days: view.days, counts: view.counts, shadow: view.signals.map(signalViewOf) };
  }
}

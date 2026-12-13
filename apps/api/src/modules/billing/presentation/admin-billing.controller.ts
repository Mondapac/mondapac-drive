import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  IssueStatement,
  ListStatementLines,
  ListStatements,
  PrepareStatement,
  ViewStatement,
} from '../application/use-cases/statements.use-case';
import {
  answer,
  fail,
  linePageBody,
  parsed,
  statementDetailBody,
  statementRowBody,
} from './billing-http';
import {
  DEFAULT_LINE_PAGE_SIZE,
  ID_PARAM,
  issueBody,
  linesQuery,
  prepareBody,
  statementListQuery,
} from './billing.schemas';

/** A path id: a malformed one answers as a missing statement. */
function statementIdOf(raw: string): Id<'Statement'> {
  if (!ID_PARAM.safeParse(raw).success) throw fail(404, 'statement.not-found');
  return raw.toLowerCase() as Id<'Statement'>;
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/**
 * The settlement of delivery fees with the marketplace (package 67), for operators (the admin
 * session cookie; a POST needs the CSRF token). Reading and preparing need `billing.statement.view`
 * and `billing.statement.prepare`; issuing fixes the amounts the marketplace is asked to pay and
 * needs the protected `billing.statement.issue`, audited. Wire shapes: `contracts/http.ts`.
 */
@ApiTags('billing')
@RoutePopulation('admin')
@Controller('billing/admin/statements')
export class AdminBillingController {
  constructor(
    private readonly listStatements: ListStatements,
    private readonly viewStatement: ViewStatement,
    private readonly listLines: ListStatementLines,
    private readonly prepare: PrepareStatement,
    private readonly issue: IssueStatement,
  ) {}

  @Get()
  @ReadsSession()
  @ApiOperation({
    summary: 'Statements, newest period first (at most 200)',
    description:
      "A draft's amounts are computed now from the open lines of its period. Not cached.",
  })
  @ApiQuery({ name: 'merchantId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: ['draft', 'issued'] })
  async list(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => statementListQuery.parse(query));
    const statements = answer(
      await this.listStatements.execute(context, {
        ...(input.merchantId === undefined ? {} : { merchantId: input.merchantId }),
        ...(input.status === undefined ? {} : { status: input.status }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return { statements: statements.map(statementRowBody) };
  }

  @Post()
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Prepare the draft statement of a merchant and period (create or refresh)',
    description:
      '`periodStart` must be a Monday (week) or the 1st (month): 422 `statement.bad-period`. ' +
      '409 `statement.already-issued` when the period was issued. The period may still be running.',
  })
  async prepareStatement(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => prepareBody.parse(body));
    const detail = answer(await this.prepare.execute(context, input));
    res.setHeader('Cache-Control', 'no-store');
    return statementDetailBody(detail);
  }

  @Get(':id')
  @ReadsSession()
  @ApiOperation({
    summary: 'One statement with its tax lines, reconciliation and credits',
    description: "A draft's totals are those of the lines it would take now. Not cached.",
  })
  async get(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const detail = answer(
      await this.viewStatement.execute(context, { statementId: statementIdOf(id) }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return statementDetailBody(detail);
  }

  @Get(':id/lines')
  @ReadsSession()
  @ApiOperation({
    summary: 'The lines of a statement, a page at a time or all (up to 20 000, for the CSV)',
  })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'all', required: false, enum: ['true', 'false'] })
  async lines(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const statementId = statementIdOf(id);
    const input = parsed(() => linesQuery.parse(query));
    const page = answer(
      await this.listLines.execute(context, {
        statementId,
        page: input.page ?? 1,
        pageSize: input.pageSize ?? DEFAULT_LINE_PAGE_SIZE,
        all: input.all ?? false,
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return linePageBody(page);
  }

  @Post(':id/issue')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Issue a statement whose period has ended (audited)',
    description:
      'Fixes its lines and totals. 409 `statement.already-issued`, 409 `statement.version-conflict`, ' +
      '422 `statement.period-open`.',
  })
  async issueStatement(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const statementId = statementIdOf(id);
    const { expectedVersion } = parsed(() => issueBody.parse(body));
    const detail = answer(await this.issue.execute(context, { statementId, expectedVersion }));
    res.setHeader('Cache-Control', 'no-store');
    return statementDetailBody(detail);
  }
}

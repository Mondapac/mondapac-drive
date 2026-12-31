import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  AddIncidentEvidence,
  AddIncidentNote,
  AdjustIncidentCourier,
  AssignIncident,
  CloseIncident,
  CreditIncident,
  DecideIncidentCredit,
  ReopenIncident,
  ResolveIncident,
} from '../application/use-cases/manage-incident.use-case';
import { ReportIncident } from '../application/use-cases/report-incident.use-case';
import {
  ListIncidents,
  ViewIncident,
  ViewIncidentReport,
} from '../application/use-cases/view-incidents.use-case';
import type { Incident } from '../domain/incident';
import {
  answer,
  detailBody,
  fail,
  listBody,
  parsed,
  reportBodyOf,
  rowBody,
} from './incidents-http';
import {
  adjustmentBody,
  assignBody,
  creditBody,
  decisionBody,
  evidenceBody,
  ID,
  listQuery,
  noteBody,
  reportBody,
  reportQuery,
  versionBody,
} from './incidents.schemas';

/** A path id: a malformed one answers as a missing incident. */
function incidentIdOf(raw: string): Id<'Incident'> {
  const id = ID.safeParse(raw);
  if (!id.success) throw fail(404, 'incident.not-found');
  return id.data as Id<'Incident'>;
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/**
 * The incident and claims centre for operators and dispatchers (handoff 92; the admin session
 * cookie, a POST needs the CSRF token). Every step names the version the admin saw (409
 * `incident.version-conflict` when it moved). Money is minor units as text. Wire shapes:
 * `contracts/http.ts`.
 */
@ApiTags('incidents')
@RoutePopulation('admin')
@Controller('incidents/admin')
export class AdminIncidentsController {
  constructor(
    private readonly listIncidents: ListIncidents,
    private readonly viewIncident: ViewIncident,
    private readonly viewReport: ViewIncidentReport,
    private readonly reportIncident: ReportIncident,
    private readonly assignIncident: AssignIncident,
    private readonly addNote: AddIncidentNote,
    private readonly addEvidence: AddIncidentEvidence,
    private readonly resolveIncident: ResolveIncident,
    private readonly creditIncident: CreditIncident,
    private readonly decideCredit: DecideIncidentCredit,
    private readonly closeIncident: CloseIncident,
    private readonly reopenIncident: ReopenIncident,
    private readonly adjustCourier: AdjustIncidentCourier,
  ) {}

  @Get('incidents')
  @ReadsSession()
  @ApiOperation({ summary: 'Incidents, newest first, with filters (page size up to 100)' })
  async list(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => listQuery.parse(query));
    const page = answer(
      await this.listIncidents.execute(context, {
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.type === undefined ? {} : { type: input.type }),
        ...(input.overdue === undefined ? {} : { overdue: input.overdue }),
        ...(input.deliveryId === undefined ? {} : { deliveryId: input.deliveryId }),
        ...(input.owner === undefined ? {} : { owner: input.owner }),
        page: input.page ?? 1,
        pageSize: input.pageSize ?? 50,
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return listBody(page);
  }

  @Post('incidents')
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Report an incident from the panel',
    description:
      '422 `incident.type-off` when the type is off in Settings > Incidents, ' +
      '`incident.delivery-required` when the type names a delivery; 404 for an unknown delivery.',
  })
  async report(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => reportBody.parse(body));
    const { incident } = answer(await this.reportIncident.execute(context, input));
    res.status(201);
    return rowBody(incident, false);
  }

  @Get('report')
  @ReadsSession()
  @ApiOperation({ summary: 'Incidents per 1000 deliveries by type, seller and courier' })
  async incidentReport(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { days } = parsed(() => reportQuery.parse(query));
    const result = answer(await this.viewReport.execute(context, { days: days ?? 30 }));
    res.setHeader('Cache-Control', 'no-store');
    return reportBodyOf(result);
  }

  @Get('incidents/:id')
  @ReadsSession()
  @ApiOperation({ summary: 'One incident with its evidence, timeline and what it may credit' })
  async get(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const detail = answer(
      await this.viewIncident.execute(context, { incidentId: incidentIdOf(id) }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return detailBody(detail);
  }

  /** Answers the incident as the detail read shows it after a step. */
  private async after(context: CallContext, incident: Incident) {
    return detailBody(
      answer(await this.viewIncident.execute(context, { incidentId: incident.id })),
    );
  }

  @Post('incidents/:id/assign')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Take the incident (or give it to an admin): open moves to investigating',
  })
  async assign(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => assignBody.parse(body));
    return this.after(
      context,
      answer(await this.assignIncident.execute(context, { incidentId, ...input })),
    );
  }

  @Post('incidents/:id/notes')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Add a note to the timeline' })
  async note(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => noteBody.parse(body));
    return this.after(
      context,
      answer(await this.addNote.execute(context, { incidentId, ...input })),
    );
  }

  @Post('incidents/:id/evidence')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Add evidence: a note of what was seen, or an https link' })
  async evidence(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => evidenceBody.parse(body));
    return this.after(
      context,
      answer(
        await this.addEvidence.execute(context, {
          incidentId,
          expectedVersion: input.expectedVersion,
          kind: input.kind,
          ...(input.reference === undefined ? {} : { reference: input.reference }),
          ...(input.note === undefined ? {} : { note: input.note }),
        }),
      ),
    );
  }

  @Post('incidents/:id/resolve')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Resolve without a credit' })
  async resolve(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => noteBody.parse(body));
    return this.after(
      context,
      answer(await this.resolveIncident.execute(context, { incidentId, ...input })),
    );
  }

  @Post('incidents/:id/credit')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Resolve with a credit to the merchant',
    description:
      'At or below the threshold of Settings > Incidents the credit applies at once (billing ' +
      'books it); above it it waits for a second admin. 422 `incident.credit-out-of-range` ' +
      'above the cap or what billing can still credit; 409 `incident.delivery-credited`.',
  })
  async credit(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => creditBody.parse(body));
    return this.after(
      context,
      answer(await this.creditIncident.execute(context, { incidentId, ...input })),
    );
  }

  @Post('incidents/:id/credit/decision')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'A second admin approves or refuses a credit that waits',
    description: '422 `incident.same-admin` for the admin who proposed it.',
  })
  async decide(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => decisionBody.parse(body));
    return this.after(
      context,
      answer(
        await this.decideCredit.execute(context, {
          incidentId,
          expectedVersion: input.expectedVersion,
          approve: input.approve,
          ...(input.note === undefined ? {} : { note: input.note }),
        }),
      ),
    );
  }

  @Post('incidents/:id/close')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Close a resolved incident' })
  async close(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => versionBody.parse(body));
    return this.after(
      context,
      answer(await this.closeIncident.execute(context, { incidentId, ...input })),
    );
  }

  @Post('incidents/:id/reopen')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Take a resolved incident back under investigation (not a credited one)',
  })
  async reopen(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => noteBody.parse(body));
    return this.after(
      context,
      answer(await this.reopenIncident.execute(context, { incidentId, ...input })),
    );
  }

  @Post('incidents/:id/courier-adjustment')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: "Adjust the courier's balance for the incident (once; never automatic)",
    description:
      "Also needs payouts' protected `payouts.adjustment.record`. Positive pays the courier, " +
      'negative recovers; at most the limit of Settings > Incidents either way.',
  })
  async adjust(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const incidentId = incidentIdOf(id);
    const input = parsed(() => adjustmentBody.parse(body));
    return this.after(
      context,
      answer(await this.adjustCourier.execute(context, { incidentId, ...input })),
    );
  }
}

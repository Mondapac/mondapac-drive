import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { RequiresApiScope } from '../../../platform/api-key-policy';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  ReportIncidentAsCourier,
  ReportIncidentAsMerchant,
} from '../application/use-cases/report-incident.use-case';
import {
  ListCourierIncidents,
  ListMerchantIncidents,
} from '../application/use-cases/view-incidents.use-case';
import { answer, fail, parsed, reporterBody } from './incidents-http';
import { ID, outsideReportBody, ownListQuery } from './incidents.schemas';

function incidentIdOf(raw: string): Id<'Incident'> {
  const id = ID.safeParse(raw);
  if (!id.success) throw fail(404, 'incident.not-found');
  return id.data as Id<'Incident'>;
}

/**
 * The courier app's incident reports (`Authorization: Bearer <session token>`, handoff 92): a
 * courier reports about a delivery it is or was assigned, or an accident or safety event on the
 * road, and reads what it reported. Idempotent on `idempotencyKey`. No money is shown.
 */
@ApiTags('incidents')
@ApiBearerAuth()
@RoutePopulation('courier')
@Controller('incidents/courier/incidents')
export class CourierIncidentsController {
  constructor(
    private readonly reportIncident: ReportIncidentAsCourier,
    private readonly listOwn: ListCourierIncidents,
  ) {}

  @Post()
  @ReadsSession()
  @ApiOperation({ summary: 'Report an incident (201, or 200 for a retry of the same key)' })
  async report(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => outsideReportBody.parse(body));
    const { created, incident } = answer(await this.reportIncident.execute(context, input));
    res.status(created ? 201 : 200);
    return reporterBody(incident, false);
  }

  @Get()
  @ReadsSession()
  @ApiOperation({ summary: 'The incidents the courier reported, newest first' })
  async list(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => ownListQuery.parse(query));
    const page = answer(
      await this.listOwn.execute(context, {
        page: input.page ?? 1,
        pageSize: input.pageSize ?? 20,
      }),
    );
    return { incidents: page.incidents.map((i) => reporterBody(i, false)), total: page.total };
  }

  @Get(':id')
  @ReadsSession()
  @ApiOperation({ summary: 'One incident the courier reported' })
  async get(@Call() context: CallContext, @Param('id') id: string) {
    const page = answer(
      await this.listOwn.execute(context, { incidentId: incidentIdOf(id), page: 1, pageSize: 1 }),
    );
    return reporterBody(page.incidents[0]!, false);
  }
}

/**
 * The merchant API's incidents (`Authorization: Bearer <key>`, handoff 92): a merchant reports
 * an incident about one of its deliveries (damaged, missing item, not received, late, cold
 * chain, courier conduct) and reads what it reported, with the credit approved.
 * Idempotent on `idempotencyKey`. Changes reach its endpoint as `delivery.incident.*` webhooks.
 */
@ApiTags('incidents')
@ApiBearerAuth()
@RoutePopulation('merchant')
@Controller('incidents/merchant/incidents')
export class MerchantIncidentsController {
  constructor(
    private readonly reportIncident: ReportIncidentAsMerchant,
    private readonly listOwn: ListMerchantIncidents,
  ) {}

  @Post()
  @RequiresApiScope('deliveries:write')
  @ReadsSession()
  @ApiOperation({ summary: 'Report an incident (201, or 200 for a retry of the same key)' })
  async report(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => outsideReportBody.parse(body));
    const { created, incident } = answer(await this.reportIncident.execute(context, input));
    res.status(created ? 201 : 200);
    return reporterBody(incident, true);
  }

  @Get()
  @RequiresApiScope('deliveries:read')
  @ReadsSession()
  @ApiOperation({ summary: 'The incidents the merchant reported, newest first' })
  async list(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => ownListQuery.parse(query));
    const page = answer(
      await this.listOwn.execute(context, {
        page: input.page ?? 1,
        pageSize: input.pageSize ?? 20,
      }),
    );
    return { incidents: page.incidents.map((i) => reporterBody(i, true)), total: page.total };
  }

  @Get(':id')
  @RequiresApiScope('deliveries:read')
  @ReadsSession()
  @ApiOperation({ summary: 'One incident the merchant reported' })
  async get(@Call() context: CallContext, @Param('id') id: string) {
    const page = answer(
      await this.listOwn.execute(context, { incidentId: incidentIdOf(id), page: 1, pageSize: 1 }),
    );
    return reporterBody(page.incidents[0]!, true);
  }
}

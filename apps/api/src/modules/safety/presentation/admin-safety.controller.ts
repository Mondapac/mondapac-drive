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
  AcknowledgeSafetyAlert,
  CreateSafetyZone,
  EndSafetyZone,
  ListSafetyAlerts,
  ListSafetyReports,
  ListSafetyZones,
  ResolveSafetyAlert,
  ReviewSafetyReport,
  ViewSafetyAlert,
  ViewSafetySummary,
} from '../application/use-cases/admin-safety.use-case';
import type * as Wire from '../contracts/http';
import {
  adminAlertWire,
  adminReportWire,
  alertsQuery,
  answer,
  contactWire,
  createZoneBody,
  emptyBody,
  parsed,
  pathId,
  reportsQuery,
  resolveBody,
  reviewBody,
  zonesQuery,
  zoneWire,
} from './safety-http';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/**
 * Courier safety for ops (package 91; the admin session cookie, a POST needs the CSRF token).
 * Reading is `safety.alert.view`; an alert's detail (shared position, emergency contact) and every
 * action on alerts and reports are `safety.alert.respond`; zones are `safety.zone.manage`. Actions are
 * audited. Never cached. Wire shapes: `contracts/http.ts`.
 */
@ApiTags('safety')
@RoutePopulation('admin')
@Controller('safety/admin')
export class AdminSafetyController {
  constructor(
    private readonly summary: ViewSafetySummary,
    private readonly listAlerts: ListSafetyAlerts,
    private readonly viewAlert: ViewSafetyAlert,
    private readonly acknowledge: AcknowledgeSafetyAlert,
    private readonly resolve: ResolveSafetyAlert,
    private readonly listReports: ListSafetyReports,
    private readonly review: ReviewSafetyReport,
    private readonly listZones: ListSafetyZones,
    private readonly createZone: CreateSafetyZone,
    private readonly endZone: EndSafetyZone,
  ) {}

  @Get('summary')
  @ReadsSession()
  @ApiOperation({ summary: 'Badge counts: open alerts and emergencies, new reports, zones' })
  async counts(
    @Call() context: CallContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.SafetySummary> {
    res.setHeader('Cache-Control', 'no-store');
    return answer(await this.summary.execute(context, {}));
  }

  @Get('alerts')
  @ReadsSession()
  @ApiOperation({ summary: 'Alerts, newest first (200 at most), without positions' })
  async alerts(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.AdminAlertList> {
    const input = parsed(() => alertsQuery.parse(query));
    const items = answer(
      await this.listAlerts.execute(context, {
        status: input.status ?? 'active',
        ...(input.kind === undefined ? {} : { kind: input.kind }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return { items: items.map(adminAlertWire) };
  }

  @Get('alerts/:alertId')
  @ReadsSession()
  @ApiOperation({ summary: "One alert with the courier's shared position and emergency contact" })
  async alert(
    @Call() context: CallContext,
    @Param('alertId') alertId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.AdminAlertDetail> {
    const id = pathId(alertId, 'safety.alert-not-found');
    const detail = answer(await this.viewAlert.execute(context, { alertId: id }));
    res.setHeader('Cache-Control', 'no-store');
    return {
      ...adminAlertWire(detail.alert),
      contact: detail.contact === null ? null : contactWire(detail.contact),
    };
  }

  @Post('alerts/:alertId/acknowledge')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Take an alert (audited)' })
  async ack(
    @Call() context: CallContext,
    @Param('alertId') alertId: string,
    @Body() body: unknown,
  ): Promise<Wire.AdminAlert> {
    parsed(() => emptyBody.parse(body ?? {}));
    const id = pathId(alertId, 'safety.alert-not-found');
    return adminAlertWire(answer(await this.acknowledge.execute(context, { alertId: id })));
  }

  @Post('alerts/:alertId/resolve')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Close an alert with a note (audited); its shared position is dropped' })
  async close(
    @Call() context: CallContext,
    @Param('alertId') alertId: string,
    @Body() body: unknown,
  ): Promise<Wire.AdminAlert> {
    const input = parsed(() => resolveBody.parse(body));
    const id = pathId(alertId, 'safety.alert-not-found');
    return adminAlertWire(
      answer(await this.resolve.execute(context, { alertId: id, note: input.note })),
    );
  }

  @Get('reports')
  @ReadsSession()
  @ApiOperation({ summary: 'Courier safety reports, newest first (200 at most)' })
  async reports(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.AdminReportList> {
    const input = parsed(() => reportsQuery.parse(query));
    const items = answer(
      await this.listReports.execute(context, { status: input.status ?? 'new' }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return { items: items.map(adminReportWire) };
  }

  @Post('reports/:reportId/review')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Review a report; flagging the place needs check-ins there (audited)' })
  async reviewReport(
    @Call() context: CallContext,
    @Param('reportId') reportId: string,
    @Body() body: unknown,
  ): Promise<Wire.AdminReport> {
    const input = parsed(() => reviewBody.parse(body));
    const id = pathId(reportId, 'safety.report-not-found');
    return adminReportWire(answer(await this.review.execute(context, { reportId: id, ...input })));
  }

  @Get('zones')
  @ReadsSession()
  @ApiOperation({ summary: 'Unsafe zones in force (active=true, default) or ended' })
  async zones(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.SafetyZoneList> {
    const input = parsed(() => zonesQuery.parse(query));
    const items = answer(await this.listZones.execute(context, { active: input.active ?? true }));
    res.setHeader('Cache-Control', 'no-store');
    return { items: items.map(zoneWire) };
  }

  @Post('zones')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Mark an unsafe zone: dispatch holds jobs there, couriers near it are told (audited)',
  })
  async create(@Call() context: CallContext, @Body() body: unknown): Promise<Wire.SafetyZone> {
    const input = parsed(() => createZoneBody.parse(body));
    return zoneWire(answer(await this.createZone.execute(context, input)));
  }

  @Post('zones/:zoneId/end')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'End an unsafe zone early (audited)' })
  async end(
    @Call() context: CallContext,
    @Param('zoneId') zoneId: string,
    @Body() body: unknown,
  ): Promise<Wire.SafetyZone> {
    parsed(() => emptyBody.parse(body ?? {}));
    const id = pathId(zoneId, 'safety.zone-not-found');
    return zoneWire(answer(await this.endZone.execute(context, { zoneId: id })));
  }
}

import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  AnswerSafetyCheck,
  ConfirmCheckIn,
  EndCheckIn,
  ListCourierAvoids,
  MarkCourierSafe,
  RaiseEmergency,
  RemoveCourierAvoid,
  RemoveEmergencyContact,
  ReportSafetyIssue,
  SendSafetyHeartbeat,
  SetEmergencyContact,
  StartCheckIn,
  ViewCourierSafety,
} from '../application/use-cases/courier-safety.use-case';
import type * as Wire from '../contracts/http';
import {
  answer,
  checkInWire,
  contactBody,
  contactWire,
  courierAlertWire,
  courierReportWire,
  emergencyBody,
  emptyBody,
  heartbeatBody,
  parsed,
  pathId,
  reportBody,
  startCheckInBody,
  statusQuery,
  statusWire,
} from './safety-http';

/**
 * The courier app's safety tools (package 91; the courier's bearer session). The courier is
 * always the session's account. Rule `permissions [safety.courier.use]`. Wire shapes:
 * `contracts/http.ts`.
 */
@ApiTags('safety')
@RoutePopulation('courier')
@Controller('safety/courier')
export class CourierSafetyController {
  constructor(
    private readonly view: ViewCourierSafety,
    private readonly heartbeat: SendSafetyHeartbeat,
    private readonly raise: RaiseEmergency,
    private readonly safe: MarkCourierSafe,
    private readonly answerCheck: AnswerSafetyCheck,
    private readonly setContact: SetEmergencyContact,
    private readonly removeContact: RemoveEmergencyContact,
    private readonly startCheckIn: StartCheckIn,
    private readonly confirmCheckIn: ConfirmCheckIn,
    private readonly endCheckIn: EndCheckIn,
    private readonly report: ReportSafetyIssue,
    private readonly listAvoids: ListCourierAvoids,
    private readonly removeAvoid: RemoveCourierAvoid,
  ) {}

  @Get('status')
  @ReadsSession()
  @ApiOperation({ summary: 'What the app shows: emergency, check-in, notices, contact' })
  async status(
    @Call() context: CallContext,
    @Query() query: unknown,
  ): Promise<Wire.CourierSafetyStatus> {
    const input = parsed(() => statusQuery.parse(query));
    return statusWire(answer(await this.view.execute(context, input)));
  }

  @Post('heartbeat')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'The position while on a job or in an emergency; answers the status',
    description: 'Nothing is stored outside a job without an open alert.',
  })
  async beat(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.CourierSafetyStatus> {
    const input = parsed(() => heartbeatBody.parse(body));
    return statusWire(answer(await this.heartbeat.execute(context, input)));
  }

  @Post('emergency')
  @RateLimit('safety-emergency')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'The emergency button: an alert for ops with the position (audited)',
    description: 'An open emergency is answered again, with the newer position; never doubled.',
  })
  async emergency(@Call() context: CallContext, @Body() body: unknown): Promise<Wire.CourierAlert> {
    const input = parsed(() => emergencyBody.parse(body));
    return courierAlertWire(answer(await this.raise.execute(context, input)));
  }

  @Post('emergency/:alertId/safe')
  @RateLimit('safety-emergency')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: '"I\'m safe now" on the courier\'s emergency (ops still close it)' })
  async markSafe(
    @Call() context: CallContext,
    @Param('alertId') alertId: string,
    @Body() body: unknown,
  ): Promise<Wire.CourierAlert> {
    parsed(() => emptyBody.parse(body ?? {}));
    const id = pathId(alertId, 'safety.alert-not-found');
    return courierAlertWire(answer(await this.safe.execute(context, { alertId: id })));
  }

  @Post('alerts/:alertId/ok')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: '"I\'m OK" to a long-stop check' })
  async ok(
    @Call() context: CallContext,
    @Param('alertId') alertId: string,
    @Body() body: unknown,
  ): Promise<Wire.CourierAlert> {
    parsed(() => emptyBody.parse(body ?? {}));
    const id = pathId(alertId, 'safety.alert-not-found');
    return courierAlertWire(answer(await this.answerCheck.execute(context, { alertId: id })));
  }

  @Put('contact')
  @ReadsSession()
  @ApiOperation({ summary: "Set the courier's emergency contact (shown to ops on an alert)" })
  async putContact(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.EmergencyContact> {
    const input = parsed(() => contactBody.parse(body));
    return contactWire(answer(await this.setContact.execute(context, input)));
  }

  @Delete('contact')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({ summary: "Remove the courier's emergency contact" })
  async deleteContact(@Call() context: CallContext): Promise<void> {
    answer(await this.removeContact.execute(context, {}));
  }

  @Post('check-ins')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Start the check-in timer of a delivery that needs one (or answer the active one)',
    description: '409 `safety.check-in-not-required` when the delivery needs none now.',
  })
  async start(@Call() context: CallContext, @Body() body: unknown): Promise<Wire.CourierCheckIn> {
    const input = parsed(() => startCheckInBody.parse(body));
    return checkInWire(answer(await this.startCheckIn.execute(context, input)));
  }

  @Post('check-ins/:checkInId/ok')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: '"I\'m OK": the check-in timer starts again' })
  async confirm(
    @Call() context: CallContext,
    @Param('checkInId') checkInId: string,
    @Body() body: unknown,
  ): Promise<Wire.CourierCheckIn> {
    parsed(() => emptyBody.parse(body ?? {}));
    const id = pathId(checkInId, 'safety.check-in-not-found');
    return checkInWire(answer(await this.confirmCheckIn.execute(context, { checkInId: id })));
  }

  @Post('check-ins/:checkInId/end')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'End the check-in timer' })
  async end(
    @Call() context: CallContext,
    @Param('checkInId') checkInId: string,
    @Body() body: unknown,
  ): Promise<Wire.CourierCheckIn> {
    parsed(() => emptyBody.parse(body ?? {}));
    const id = pathId(checkInId, 'safety.check-in-not-found');
    return checkInWire(answer(await this.endCheckIn.execute(context, { checkInId: id })));
  }

  @Post('reports')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Report a safety issue at a stop of the courier's delivery",
    description: '"avoid": don\'t send me there again; never affects ranking or pay.',
  })
  async createReport(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.CourierReport> {
    const input = parsed(() => reportBody.parse(body));
    return courierReportWire(answer(await this.report.execute(context, input)));
  }

  @Get('avoids')
  @ReadsSession()
  @ApiOperation({ summary: 'The places the courier asked not to be sent to' })
  async avoids(@Call() context: CallContext): Promise<Wire.CourierAvoidList> {
    const items = answer(await this.listAvoids.execute(context, {}));
    return { items: items.map(courierReportWire) };
  }

  @Delete('avoids/:reportId')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({ summary: 'Take back a "don\'t send me there" (the report stays for ops)' })
  async removeAvoidance(
    @Call() context: CallContext,
    @Param('reportId') reportId: string,
  ): Promise<void> {
    const id = pathId(reportId, 'safety.report-not-found');
    answer(await this.removeAvoid.execute(context, { reportId: id }));
  }
}

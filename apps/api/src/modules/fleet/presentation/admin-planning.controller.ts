import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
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
  ListCourierMessages,
  SendCourierMessage,
} from '../application/use-cases/courier-actions.use-case';
import { ViewCourierPerformance } from '../application/use-cases/courier-performance.use-case';
import {
  CopyShiftPlanWeek,
  PublishShiftPlanWeek,
  RemovePlannedShift,
  SetPlannedShift,
  ViewShiftPlanWeek,
} from '../application/use-cases/shift-plans.use-case';
import { answer, parsed, pathId } from './fleet-http';
import {
  copyWeekBody,
  messageBody,
  performanceQuery,
  publishWeekBody,
  setShiftBody,
  shiftPlanQuery,
} from './fleet.schemas';
import {
  messageListBody,
  performanceBody,
  plannedShiftBody,
  shiftPlanWeekBody,
} from './planning-presenter';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

const courierIdOf = (raw: string): Id<'Courier'> =>
  pathId<'Courier'>(raw, 'fleet.courier.not-found');

/**
 * The panel's courier performance, messages and shift plans (handoff 66; the admin session
 * cookie). Reads are `no-store`. Shift plans are of employed couriers; every change is audited
 * with ids and counts, never a message text.
 */
@ApiTags('fleet')
@RoutePopulation('admin')
@Controller('fleet/admin')
export class AdminPlanningController {
  constructor(
    private readonly viewPerformance: ViewCourierPerformance,
    private readonly sendMessage: SendCourierMessage,
    private readonly listMessages: ListCourierMessages,
    private readonly viewPlan: ViewShiftPlanWeek,
    private readonly setShift: SetPlannedShift,
    private readonly removeShift: RemovePlannedShift,
    private readonly copyWeek: CopyShiftPlanWeek,
    private readonly publishWeek: PublishShiftPlanWeek,
  ) {}

  @Get('couriers/:courierId/performance')
  @ReadsSession()
  @ApiOperation({
    summary: "A courier's performance over the last 7 or 30 days",
    description:
      'Offers (sent, accepted, declined, expired), acceptance rate, deliveries (delivered, ' +
      'failed, with a promise, on time), on-time rate and the mean pickup and drop seconds, ' +
      'from fleet’s read model (kept 90 days). A rate is null with nothing to divide. Not cached.',
  })
  @ApiQuery({ name: 'days', required: true, description: '7 or 30' })
  async performance(
    @Call() context: CallContext,
    @Param('courierId') raw: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const courierId = courierIdOf(raw);
    const { days } = parsed(() => performanceQuery.parse(query));
    const result = await answer(() => this.viewPerformance.execute(context, { courierId, days }));
    res.setHeader('Cache-Control', 'no-store');
    return performanceBody(result);
  }

  @Post('couriers/:courierId/messages')
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Send a courier a message',
    description:
      '`text` 1 to 500 characters after trimming, no control characters. The courier gets a ' +
      'push with the message id only and reads the text from the courier app; messages are ' +
      'kept 30 days. Audited with the message id, never the text.',
  })
  async send(@Call() context: CallContext, @Param('courierId') raw: string, @Body() body: unknown) {
    const courierId = courierIdOf(raw);
    const { text } = parsed(() => messageBody.parse(body));
    const sent = await answer(() => this.sendMessage.execute(context, { courierId, text }));
    return { messageId: sent.messageId, sentAt: sent.sentAt.toString() };
  }

  @Get('couriers/:courierId/messages')
  @ReadsSession()
  @ApiOperation({ summary: 'The last 50 messages sent to a courier, newest first' })
  async messages(
    @Call() context: CallContext,
    @Param('courierId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const courierId = courierIdOf(raw);
    const list = await answer(() => this.listMessages.execute(context, { courierId }));
    res.setHeader('Cache-Control', 'no-store');
    return messageListBody(list);
  }

  @Get('shift-plans')
  @ReadsSession()
  @ApiOperation({
    summary: 'One week of the shift plan with coverage against expected demand',
    description:
      '`week` is a Monday (default: this week in the Market zone); 400 ' +
      '`fleet.shift-plan.week-invalid` otherwise. `serviceArea` narrows shifts, couriers and ' +
      'planned coverage; expected demand stays Market-wide. Not cached.',
  })
  @ApiQuery({ name: 'week', required: false })
  @ApiQuery({ name: 'serviceArea', required: false })
  async plan(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { week, serviceArea } = parsed(() => shiftPlanQuery.parse(query));
    const view = await answer(() =>
      this.viewPlan.execute(context, {
        ...(week === undefined ? {} : { week }),
        ...(serviceArea === undefined ? {} : { serviceArea }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return shiftPlanWeekBody(view);
  }

  @Put('shift-plans/shifts')
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: "Set a courier's planned shift of one day (creates or replaces)",
    description:
      'Employed, active couriers only; 15-minute steps, 60 to 720 minutes, ending by 24:00; ' +
      'the area must exist and the vehicle be one of the courier’s active vehicles; a past ' +
      'day is refused (409 `fleet.shift-plan.past`). Audited.',
  })
  async set(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => setShiftBody.parse(body));
    const shift = await answer(() =>
      this.setShift.execute(context, {
        courierId: input.courierId as Id<'Courier'>,
        date: input.date,
        start: input.start,
        minutes: input.minutes,
        serviceAreaCode: input.serviceAreaCode,
        vehicleId: (input.vehicleId ?? null) as Id<'Vehicle'> | null,
      }),
    );
    return plannedShiftBody(shift);
  }

  @Post('shift-plans/shifts/:shiftId/remove')
  @HttpCode(204)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Remove a planned shift (audited)' })
  async remove(@Call() context: CallContext, @Param('shiftId') raw: string): Promise<void> {
    const shiftId = pathId<'PlannedShift'>(raw, 'fleet.shift-plan.shift-not-found');
    await answer(() => this.removeShift.execute(context, { shiftId }));
  }

  @Post('shift-plans/copy')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: "Copy one week's shifts into another week",
    description:
      'For courier-days still empty in `to`; skips couriers no longer active employees, past ' +
      'days and unknown areas, and drops a vehicle no longer active. Audited.',
  })
  async copy(@Call() context: CallContext, @Body() body: unknown) {
    const { from, to } = parsed(() => copyWeekBody.parse(body));
    return answer(() => this.copyWeek.execute(context, { from, to }));
  }

  @Post('shift-plans/publish')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Publish a week: its shifts as they are now become what couriers see',
    description: 'Audited. A week that has ended answers 409 `fleet.shift-plan.past`.',
  })
  async publish(@Call() context: CallContext, @Body() body: unknown) {
    const { week } = parsed(() => publishWeekBody.parse(body));
    return answer(() => this.publishWeek.execute(context, { week }));
  }
}

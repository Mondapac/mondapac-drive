import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  CancelOpenShift,
  ClaimOpenShift,
  CreateOpenShift,
  ListOpenShiftsForCourier,
  ReleaseOpenShift,
} from '../application/use-cases/open-shifts.use-case';
import {
  ViewForecast,
  ViewForecastAccuracy,
} from '../application/use-cases/view-forecast.use-case';
import { answer, openShiftId, parsed } from './forecasting-http';
import { courierOpenShiftBody, dayBody, openShiftBody } from './forecasting-presenter';
import { forecastQuery, openShiftBody as openShiftInput } from './forecasting.schemas';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/**
 * The panel's demand forecast (handoff 100; the admin session cookie): the forecast, suggested
 * and booked couriers and gaps of the horizon, the forecast's accuracy, and open shifts for gig
 * couriers. Reads are `no-store`. Counts only: no courier or recipient is named.
 */
@ApiTags('forecasting')
@RoutePopulation('admin')
@Controller('forecasting/admin')
export class AdminForecastingController {
  constructor(
    private readonly viewForecast: ViewForecast,
    private readonly viewAccuracy: ViewForecastAccuracy,
    private readonly createOpenShift: CreateOpenShift,
    private readonly cancelOpenShift: CancelOpenShift,
  ) {}

  @Get('forecast')
  @ReadsSession()
  @ApiOperation({
    summary: 'The demand forecast of the horizon, with suggested and booked couriers and gaps',
    description:
      'Per slot of every day of the horizon (the Market’s clock): bookings expected, couriers ' +
      'suggested, couriers booked (planned shifts of employees and open shifts taken) and the ' +
      'gap; per area the runs of slots short of couriers as suggested open shifts, and the ' +
      'open shifts. Without `area`, the areas added up (no gap runs). `state` off: no figures.',
  })
  @ApiQuery({ name: 'area', required: false, description: 'A service area code' })
  async forecast(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { area } = parsed(() => forecastQuery.parse(query));
    const view = await answer(() =>
      this.viewForecast.execute(context, area === undefined ? {} : { serviceAreaCode: area }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return {
      ...view,
      days: view.days.map(dayBody),
      openShifts: view.openShifts.map(openShiftBody),
    };
  }

  @Get('accuracy')
  @ReadsSession()
  @ApiOperation({
    summary: 'How well the day-ahead forecasts matched the bookings (MAPE, WAPE, bias)',
    description:
      'Over the last `accuracyDays` days to yesterday, in total and per day. MAPE counts the ' +
      'slots that had bookings; a figure is null without any.',
  })
  @ApiQuery({ name: 'area', required: false, description: 'A service area code' })
  async accuracy(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { area } = parsed(() => forecastQuery.parse(query));
    const view = await answer(() =>
      this.viewAccuracy.execute(context, area === undefined ? {} : { serviceAreaCode: area }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return view;
  }

  @Post('open-shifts')
  @HttpCode(201)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Open a shift for gig couriers (from a gap of the forecast)',
    description:
      'Audited. Only while the forecast is on: 409 `forecasting.shadow` or `forecasting.off`. ' +
      'A day within the horizon, starting in the future, 1 to 12 hours in quarter hours.',
  })
  async open(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => openShiftInput.parse(body));
    return openShiftBody(await answer(() => this.createOpenShift.execute(context, input)));
  }

  @Post('open-shifts/:openShiftId/cancel')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Cancel an open shift before it starts',
    description: 'Audited. Its takers stay on record and are not penalised.',
  })
  async cancel(@Call() context: CallContext, @Param('openShiftId') raw: string) {
    const id = openShiftId(raw);
    return openShiftBody(
      await answer(() => this.cancelOpenShift.execute(context, { openShiftId: id })),
    );
  }
}

/**
 * The courier app's open shifts (handoff 100; the courier's bearer session): the open ones, take
 * one, let it go. Only gig couriers take one; letting one go before it starts is never
 * penalised.
 */
@ApiTags('forecasting')
@RoutePopulation('courier')
@Controller('forecasting/courier/open-shifts')
export class CourierOpenShiftsController {
  constructor(
    private readonly listOpenShifts: ListOpenShiftsForCourier,
    private readonly claimOpenShift: ClaimOpenShift,
    private readonly releaseOpenShift: ReleaseOpenShift,
  ) {}

  @Get()
  @ReadsSession()
  @ApiOperation({
    summary: 'The open shifts a gig courier may take',
    description: 'Empty, with `offered` false, unless the forecast is on. Not cached.',
  })
  async list(@Call() context: CallContext, @Res({ passthrough: true }) res: Response) {
    const view = await answer(() => this.listOpenShifts.execute(context, {}));
    res.setHeader('Cache-Control', 'no-store');
    return { ...view, shifts: view.shifts.map(courierOpenShiftBody) };
  }

  @Post(':openShiftId/claim')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Take an open shift',
    description:
      'Active gig couriers only (403 `forecasting.courier-not-eligible`). 409 when it is full, ' +
      'closed (the cut-off before its start), cancelled, taken already or past the day limit.',
  })
  async claim(@Call() context: CallContext, @Param('openShiftId') raw: string) {
    const id = openShiftId(raw);
    return courierOpenShiftBody(
      await answer(() => this.claimOpenShift.execute(context, { openShiftId: id })),
    );
  }

  @Post(':openShiftId/release')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Let a taken open shift go before it starts (never penalised)',
  })
  async release(@Call() context: CallContext, @Param('openShiftId') raw: string) {
    const id = openShiftId(raw);
    return courierOpenShiftBody(
      await answer(() => this.releaseOpenShift.execute(context, { openShiftId: id })),
    );
  }
}

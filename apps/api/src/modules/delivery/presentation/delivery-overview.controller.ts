import { Controller, Get, HttpException, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { CallContext, Temporal } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { z } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  ViewDeliveryOverview,
  type DeliveryOverview,
} from '../application/use-cases/delivery-overview.use-case';
import { OVERVIEW_RANGES } from '../domain/overview';

const overviewQuery = z.object({ range: z.enum(OVERVIEW_RANGES).default('today') });

const iso = (instant: Temporal.Instant): string => instant.toString();

/** The answer: instants as ISO strings, money as minor units with the Market's currency. */
export function presentOverview(overview: DeliveryOverview) {
  return {
    range: overview.range,
    timezone: overview.timezone,
    currency: overview.currency,
    serviceLevel: overview.serviceLevel,
    period: {
      from: iso(overview.period.from),
      to: iso(overview.period.to),
      previousFrom: iso(overview.period.previousFrom),
      previousTo: iso(overview.period.previousTo),
      bucket: overview.period.bucket,
    },
    current: overview.current,
    previous: overview.previous,
    bookings: {
      starts: overview.bookings.starts.map(iso),
      current: overview.bookings.current,
      previous: overview.bookings.previous,
    },
    onTime: overview.onTime.map((day) => ({ ...day, start: iso(day.start) })),
    live: overview.live,
    sellers: overview.sellers,
    areas: overview.areas,
    suburbs: overview.suburbs,
    generatedAt: iso(overview.generatedAt),
  };
}

/**
 * The operations dashboard's figures (package 72) for operators and dispatchers (the admin
 * session cookie). A read: no CSRF token. Figures only, no address or recipient.
 */
@ApiTags('delivery')
@RoutePopulation('admin')
@Controller('delivery/admin')
export class AdminDeliveryOverviewController {
  constructor(private readonly viewOverview: ViewDeliveryOverview) {}

  @Get('overview')
  @ReadsSession()
  @ApiOperation({
    summary: 'The dashboard figures of the Market for today, 7 or 30 days',
    description:
      'Bookings, on-time rate, pickup and drop-off minutes, failures, cancellations, cold-chain ' +
      'breaches and fees against the period before; bookings by hour (today) or day; on-time ' +
      'rate by day; live counts by status; the busiest sellers, service areas and suburbs. In ' +
      "the Market's time zone. Not cached.",
  })
  @ApiQuery({ name: 'range', required: false, enum: OVERVIEW_RANGES })
  async overview(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsedQuery = overviewQuery.safeParse(query);
    if (!parsedQuery.success) {
      throw new HttpException(
        {
          statusCode: 400,
          code: 'validation.failed',
          details: { fields: [{ path: 'range', code: 'invalid_value' }] },
        },
        400,
      );
    }
    const result = await this.viewOverview.execute(context, { range: parsedQuery.data.range });
    res.setHeader('Cache-Control', 'no-store');
    if (result.ok) return presentOverview(result.value);
    const status =
      (ACCESS_DENIED_STATUS as Readonly<Record<string, number>>)[result.error.code] ?? 422;
    throw new HttpException({ statusCode: status, code: result.error.code }, status);
  }
}

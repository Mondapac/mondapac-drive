import { RequiresApiScope } from '../../../platform/api-key-policy';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { z, ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  MarkOrderReady,
  ViewMerchantScorecards,
  ViewOrderReadiness,
  ViewSellerScorecards,
  type OrderReadiness,
  type ReadinessView,
  type Scorecard,
} from '../application/use-cases/seller-sla.use-case';
import { SetParcels } from '../application/use-cases/parcel-custody.use-case';
import { scorecardCsv, type SellerScore } from '../domain/sellers-sla';
import { MAX_SELLER_KEY, sellerKeyOf, type SellerRange } from '../domain/sellers';
import { readyBody } from './delivery.schemas';
import { presentParcels } from './parcel-custody.controller';

// Package 101: the seller's order-ready signal (merchant API), the seller scorecard (panel and
// the marketplace's weekly pull, JSON or CSV) and a delivery's readiness for operators.

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'delivery.not-found': 404,
  'delivery.conflict': 409,
  'ready.too-late': 409,
  'parcel.locked': 409,
  'parcel.too-many-changes': 409,
  'scorecard.week-ahead': 422,
  'validation.failed': 400,
  ...ACCESS_DENIED_STATUS,
});

function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

function parsed<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ZodError) {
      throw fail(400, 'validation.failed', {
        fields: error.issues
          .slice(0, 10)
          .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    throw error;
  }
}

function answer<T>(result: Result<T, { readonly code: string; readonly message?: string }>): T {
  if (result.ok) return result.value;
  const { code, message } = result.error;
  throw fail(STATUS[code] ?? 422, code, message === undefined ? undefined : { message });
}

/** A path id: a malformed one answers as a missing delivery. */
function deliveryIdOf(raw: string): Id<'Delivery'> {
  const id = parseId<'Delivery'>(raw);
  if (!id.ok) throw fail(404, 'delivery.not-found');
  return id.value;
}

const iso = (instant: { toString(): string } | null): string | null =>
  instant === null ? null : instant.toString();

const week = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, 'must be YYYY-MM-DD');

const adminQuery = z
  .strictObject({
    days: z
      .enum(['7', '30', '90'])
      .transform((value) => Number(value) as SellerRange)
      .optional(),
    week: week.optional(),
    /** The week this many weeks before the current one (0 is the current week). */
    weeksAgo: z
      .string()
      .regex(/^([0-9]|[1-4][0-9]|5[0-2])$/u, 'must be 0 to 52')
      .transform(Number)
      .optional(),
    seller: z.string().min(1).max(MAX_SELLER_KEY).optional(),
    format: z.enum(['json', 'csv']).optional(),
  })
  .refine(
    (query) =>
      [query.days, query.week, query.weeksAgo].filter((value) => value !== undefined).length <= 1,
    { message: 'ask for days, a week or weeksAgo, only one', path: ['week'] },
  );

const merchantQuery = z.strictObject({
  week: week.optional(),
  format: z.enum(['json', 'csv']).optional(),
});

function scoreBody(score: SellerScore) {
  return { ...score, targets: { ...score.targets } };
}

/** The scorecard answer: `{ period, truncated, sla, latePickupMinutes, scores }`. */
export function presentScorecard(card: Scorecard) {
  return {
    period: {
      from: card.period.from.toString(),
      to: card.period.to.toString(),
      firstDay: card.period.firstDay,
      lastDay: card.period.lastDay,
    },
    truncated: card.truncated,
    sla: { ...card.sla },
    latePickupMinutes: card.latePickupMinutes,
    scores: card.scores.map(scoreBody),
  };
}

function sendCsv(res: Response, card: Scorecard): string {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="seller-scorecard-${card.period.firstDay}-${card.period.lastDay}.csv"`,
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return scorecardCsv(card.scores);
}

const readinessBody = (ready: OrderReadiness) => ({
  deliveryId: ready.deliveryId,
  prepMinutes: ready.prepMinutes,
  readyBy: iso(ready.readyBy),
  readyAt: iso(ready.readyAt),
  changed: ready.changed,
});

/**
 * The merchant's side (the marketplace's API key): mark an order ready, and pull the weekly
 * seller scorecard of its own sellers.
 */
@ApiTags('delivery')
@ApiBearerAuth()
@RoutePopulation('merchant')
@Controller('delivery')
export class MerchantSellerSlaController {
  constructor(
    private readonly markReady: MarkOrderReady,
    private readonly merchantScorecards: ViewMerchantScorecards,
    private readonly setParcels: SetParcels,
  ) {}

  @Post('deliveries/:id/ready')
  @RequiresApiScope('deliveries:write')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Say one of the merchant's orders is ready for pickup",
    description:
      'Recorded once; a repeat answers the first signal with `changed: false`. 409 ' +
      '`ready.too-late` after the pickup. With ready gating on, a held offer goes out at once. ' +
      'Optional body `parcels` (package 93): the parcels as packed, set first as by PUT ' +
      '`parcels`; when they are refused, the order is not marked ready.',
  })
  async ready(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const deliveryId = deliveryIdOf(id);
    const input = parsed(() =>
      readyBody.parse(
        typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {},
      ),
    );
    const parcels =
      input.parcels === undefined
        ? undefined
        : presentParcels(
            answer(await this.setParcels.execute(context, { deliveryId, parcels: input.parcels })),
          );
    const ready = readinessBody(answer(await this.markReady.execute(context, { deliveryId })));
    return parcels === undefined ? ready : { ...ready, parcels: parcels.parcels };
  }

  @Get('seller-scorecards')
  @RequiresApiScope('deliveries:read')
  @ReadsSession()
  @ApiOperation({
    summary: "The weekly scorecard of the merchant's sellers (JSON, or CSV with format=csv)",
    description:
      '`week` is any date of the week (Monday to Sunday, the Market zone); the current week ' +
      'when absent. Money is minor units of the Market currency.',
  })
  @ApiQuery({ name: 'week', required: false })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv'] })
  async scorecard(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => merchantQuery.parse(query));
    const card = answer(
      await this.merchantScorecards.execute(context, {
        ...(input.week === undefined ? {} : { week: input.week }),
      }),
    );
    if (input.format === 'csv') return sendCsv(res, card);
    res.setHeader('Cache-Control', 'no-store');
    return presentScorecard(card);
  }
}

/** The operators' side (the admin session): the scorecard and a delivery's readiness. */
@ApiTags('delivery')
@RoutePopulation('admin')
@Controller('delivery/admin')
export class AdminSellerSlaController {
  constructor(
    private readonly scorecards: ViewSellerScorecards,
    private readonly readiness: ViewOrderReadiness,
  ) {}

  @Get('seller-scorecards')
  @ReadsSession()
  @ApiOperation({
    summary: 'The seller scorecard over the last 7, 30 or 90 days, or one week',
    description:
      'Per seller: prep time against the promise, courier wait at the pickup, orders not ready, ' +
      'cold-chain breaches at the pickup, waiting charges of the seller’s fault. `seller` keeps ' +
      'one seller (its key). CSV with format=csv. Reads at most 10 000 bookings (`truncated`).',
  })
  @ApiQuery({ name: 'days', required: false, enum: ['7', '30', '90'] })
  @ApiQuery({ name: 'week', required: false })
  @ApiQuery({ name: 'weeksAgo', required: false })
  @ApiQuery({ name: 'seller', required: false })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv'] })
  async scorecard(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => adminQuery.parse(query));
    const sellerKey = input.seller === undefined ? undefined : sellerKeyOf(input.seller);
    const card = answer(
      await this.scorecards.execute(context, {
        period:
          input.week !== undefined
            ? { kind: 'week', week: input.week }
            : input.days !== undefined
              ? { kind: 'days', days: input.days }
              : {
                  kind: 'week',
                  ...(input.weeksAgo === undefined ? {} : { weeksAgo: input.weeksAgo }),
                },
        ...(sellerKey === undefined || sellerKey === '' ? {} : { sellerKey }),
      }),
    );
    if (input.format === 'csv') return sendCsv(res, card);
    res.setHeader('Cache-Control', 'no-store');
    return presentScorecard(card);
  }

  @Get('deliveries/:id/readiness')
  @ReadsSession()
  @ApiOperation({
    summary: "A delivery's order readiness: promised prep, ready time, signal, gating",
  })
  async readinessOf(@Call() context: CallContext, @Param('id') id: string) {
    const deliveryId = deliveryIdOf(id);
    const view: ReadinessView = answer(await this.readiness.execute(context, { deliveryId }));
    return {
      prepMinutes: view.prepMinutes,
      readyBy: iso(view.readyBy),
      readyAt: iso(view.readyAt),
      gating: view.gating,
      offersFrom: iso(view.offersFrom),
    };
  }
}

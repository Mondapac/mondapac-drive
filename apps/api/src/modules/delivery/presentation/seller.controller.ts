import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Param,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { parsePlainText, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { z, ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  ListSellers,
  SaveSellerProfile,
  ViewSeller,
  type SellerDetail,
  type SellerList,
} from '../application/use-cases/sellers.use-case';
import { likeText } from '../domain/admin-operations';
import {
  DEFAULT_SELLER_RANGE,
  MAX_HANDOVER_NOTES_LENGTH,
  MAX_HOURS_LENGTH,
  MAX_SELLER_KEY,
  sellerKeyOf,
  type LatePickup,
  type SellerDay,
  type SellerProfile,
  type SellerRange,
  type SellerRow,
} from '../domain/sellers';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'seller.not-found': 404,
  'seller.version-conflict': 409,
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

const plainText = (schema: z.ZodString) =>
  schema.refine((value) => parsePlainText(value).ok, {
    message: 'must not contain control or invisible formatting characters',
  });

const rangeParam = z.enum(['7', '30', '90']).transform((value) => Number(value) as SellerRange);

const listQuery = z.strictObject({
  q: z.string().min(1).max(100).optional(),
  days: rangeParam.optional(),
});

const detailQuery = z.strictObject({ days: rangeParam.optional() });

/** A seller key in a path: 1 to 120 characters of plain text, trimmed and in lower case. */
const sellerKeyParam = plainText(
  z
    .string()
    .min(1)
    .max(MAX_SELLER_KEY * 2),
).transform(sellerKeyOf);

function sellerKeyOfPath(raw: string): string {
  const key = parsed(() => sellerKeyParam.parse(raw));
  if (key === '' || key === '.' || key === '..' || key.length > MAX_SELLER_KEY) {
    throw fail(400, 'validation.failed', { fields: [{ path: 'sellerKey', code: 'too_small' }] });
  }
  return key;
}

const profileBody = z.strictObject({
  hours: plainText(z.string().trim().max(MAX_HOURS_LENGTH)).nullish(),
  handoverNotes: plainText(z.string().trim().max(MAX_HANDOVER_NOTES_LENGTH)).nullish(),
  /** 0 creates the profile; otherwise the version the panel read. */
  expectedVersion: z.number().int().min(0).max(1_000_000),
});

const iso = (instant: { toString(): string }): string => instant.toString();

export const sellerRowBody = (row: SellerRow) => ({
  sellerKey: row.sellerKey,
  name: row.name,
  pickupAddress: row.pickupAddress,
  pickupSuburb: row.pickupSuburb,
  pickupPostcode: row.pickupPostcode,
  deliveries: row.deliveries,
  delivered: row.delivered,
  failed: row.failed,
  cancelled: row.cancelled,
  failureRatePercent: row.failureRatePercent,
  latePickups: row.latePickups,
  lastBookedAt: iso(row.lastBookedAt),
});

const profileOut = (profile: SellerProfile) => ({
  hours: profile.hours,
  handoverNotes: profile.handoverNotes,
  updatedAt: iso(profile.updatedAt),
  updatedBy: profile.updatedBy,
  version: profile.version,
});

const latePickupBody = (late: LatePickup) => ({
  deliveryId: late.deliveryId,
  number: late.number,
  externalReference: late.externalReference,
  waitedMinutes: late.waitedMinutes,
  at: iso(late.at),
});

const dayBody = (day: SellerDay) => ({ ...day });

/** The list answer: `{ days, truncated, sellers }`. */
export function presentSellerList(list: SellerList) {
  return {
    days: list.days,
    truncated: list.truncated,
    sellers: list.sellers.map(sellerRowBody),
  };
}

/** The detail answer: `{ seller, profile, latePickups, byDay }`. */
export function presentSellerDetail(detail: SellerDetail) {
  return {
    seller: sellerRowBody(detail.seller),
    profile: detail.profile === null ? null : profileOut(detail.profile),
    latePickups: detail.latePickups.map(latePickupBody),
    byDay: detail.byDay.map(dayBody),
  };
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/**
 * The sellers of the marketplace (package 67), for operators and dispatchers (the admin session
 * cookie; an unsafe method needs the CSRF token). A seller is a pickup point: the pickup
 * contact of its bookings, keyed by that name trimmed and in lower case. Figures and the ops
 * profile only: no recipient and no courier.
 */
@ApiTags('delivery')
@RoutePopulation('admin')
@Controller('delivery/admin/sellers')
export class AdminSellerController {
  constructor(
    private readonly listSellers: ListSellers,
    private readonly viewSeller: ViewSeller,
    private readonly saveProfile: SaveSellerProfile,
  ) {}

  @Get()
  @ReadsSession()
  @ApiOperation({
    summary: 'The sellers (pickup points) with what they booked in the last 7, 30 or 90 days',
    description:
      'Busiest first, at most 500. Failure rate is failed / (delivered + failed). A late pickup ' +
      "is a courier's wait at the pickup over the Market's threshold. `truncated` says more than " +
      '10 000 bookings were in the window. Days are the Market zone, today included. Not cached.',
  })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'days', required: false, enum: ['7', '30', '90'] })
  async list(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { q, days } = parsed(() => listQuery.parse(query));
    const text = likeText(q);
    const list = answer(
      await this.listSellers.execute(context, {
        days: days ?? DEFAULT_SELLER_RANGE,
        ...(text === undefined ? {} : { q: text }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return presentSellerList(list);
  }

  @Get(':sellerKey')
  @ReadsSession()
  @ApiOperation({
    summary: 'One seller: its row, ops profile, newest late pickups and per-day series',
    description: '404 `seller.not-found` with no booking in the window and no profile.',
  })
  @ApiQuery({ name: 'days', required: false, enum: ['7', '30', '90'] })
  async get(
    @Call() context: CallContext,
    @Param('sellerKey') rawKey: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const sellerKey = sellerKeyOfPath(rawKey);
    const { days } = parsed(() => detailQuery.parse(query));
    const detail = answer(
      await this.viewSeller.execute(context, { sellerKey, days: days ?? DEFAULT_SELLER_RANGE }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return presentSellerDetail(detail);
  }

  @Put(':sellerKey/profile')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: "Save a seller's opening hours and handover notes (audited)",
    description:
      'Plain text; blank means none. `expectedVersion` 0 creates the profile, otherwise the ' +
      'version read; 409 `seller.version-conflict` when it moved. 404 `seller.not-found` for a ' +
      'seller that never booked.',
  })
  async save(
    @Call() context: CallContext,
    @Param('sellerKey') rawKey: string,
    @Body() body: unknown,
  ) {
    const sellerKey = sellerKeyOfPath(rawKey);
    const input = parsed(() => profileBody.parse(body));
    return profileOut(
      answer(
        await this.saveProfile.execute(context, {
          sellerKey,
          hours: input.hours,
          handoverNotes: input.handoverNotes,
          expectedVersion: input.expectedVersion,
        }),
      ),
    );
  }
}

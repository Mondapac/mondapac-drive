import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { money, Temporal, type CallContext, type Money } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  GetCourierBalance,
  GetEarningsSummary,
} from '../application/use-cases/get-courier-balance.use-case';
import { StartPayoutOnboarding } from '../application/use-cases/start-payout-onboarding.use-case';
import {
  GetCourierStatement,
  GetDeliveryPay,
  type CourierStatement,
} from '../application/use-cases/courier-statements.use-case';
import {
  QuoteInstantPayout,
  RequestInstantPayout,
} from '../application/use-cases/instant-payouts.use-case';
import {
  answer,
  entryBody,
  fail,
  instantBody as instantPayoutBody,
  moneyBody,
  parsed,
} from './payouts-http';
import {
  courierStatementQuery,
  DELIVERY_ID_PARAM,
  instantBody,
  statementQuery,
} from './payouts.schemas';
import { statementCsv, statementPdf } from './statement-files';

const statementBody = (statement: CourierStatement) => ({
  period: {
    kind: statement.period.kind,
    firstDay: statement.period.firstDay.toString(),
    lastDay: statement.period.endDay.subtract({ days: 1 }).toString(),
  },
  view: statement.view,
  currency: statement.currency,
  deliveries: statement.deliveries,
  totals: Object.fromEntries(
    (Object.entries(statement.totals) as [string, Money][]).map(([name, value]) => [
      name,
      moneyBody(value),
    ]),
  ),
  deliveryLines: statement.deliveryLines.map((line) => ({
    deliveryId: line.deliveryId,
    deliveredAt: line.deliveredAt.toString(),
    vehicle: line.vehicle,
    distanceMetres: line.distanceMetres,
    total: moneyBody(line.earning.total),
  })),
  months: statement.months.map((month) => ({
    month: month.month,
    gross: moneyBody(month.gross),
    tax: moneyBody(month.tax),
    deliveries: month.deliveries,
  })),
  truncated: statement.truncated,
});

/**
 * The courier app's earnings API (`Authorization: Bearer <session token>`): the signed-in
 * courier's own summary, balance and payout onboarding. The courier is the session's account,
 * never a path or body field.
 */
@ApiTags('payouts')
@ApiBearerAuth()
@RoutePopulation('courier')
@Controller('payouts/courier/me')
export class CourierPayoutsController {
  constructor(
    private readonly summary: GetEarningsSummary,
    private readonly balance: GetCourierBalance,
    private readonly onboarding: StartPayoutOnboarding,
    private readonly instantQuote: QuoteInstantPayout,
    private readonly instantRequest: RequestInstantPayout,
    private readonly statement: GetCourierStatement,
    private readonly deliveryPay: GetDeliveryPay,
  ) {}

  @Get('instant')
  @ReadsSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'What the courier may cash out to a debit card now, its fee, and recent cash-outs',
    description:
      '`quote.refusal` says why nothing can be cashed out now (off, shadow, closed-hours, ' +
      'not-eligible, run-in-progress, daily-count, daily-cap, below-minimum, fee-too-high).',
  })
  async getInstant(@Call() context: CallContext) {
    const { quote, recent } = answer(await this.instantQuote.execute(context, {}));
    return {
      quote: {
        state: quote.state,
        available: moneyBody(quote.available),
        fee: moneyBody(quote.fee),
        net: moneyBody(quote.net),
        minimum: moneyBody(quote.minimum),
        maximum: moneyBody(quote.maximum),
        remainingToday: moneyBody(quote.remainingToday),
        remainingCount: quote.remainingCount,
        ...(quote.refusal === undefined ? {} : { refusal: quote.refusal }),
        ...(quote.holdReason === undefined ? {} : { holdReason: quote.holdReason }),
      },
      recent: recent.map(instantPayoutBody),
    };
  }

  @Post('instant')
  @HttpCode(200)
  @ReadsSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Cash out settled earnings to a debit card now, for a fee',
    description:
      'Body `{ amount: { amount, currency }, key }`: the gross (fee included) and one ' +
      'idempotency key per tap; the same key answers the same cash-out (`recorded: false`). ' +
      'Refusals are 409/422 `payouts.instant-*`; 409 `payouts.instant-busy` when another ' +
      'cash-out is being made.',
  })
  async requestInstant(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => instantBody.parse(body));
    const done = answer(
      await this.instantRequest.execute(context, {
        amount: money(BigInt(input.amount.amount), input.amount.currency),
        key: input.key,
      }),
    );
    return { recorded: done.recorded, payout: instantPayoutBody(done.payout) };
  }

  @Get('statements')
  @ReadsSession()
  @ApiOperation({
    summary: "The courier's statement of a week or a tax year, as JSON, CSV or PDF",
    description:
      '`period` week|year, `day` a local date inside it (today when absent), `format` ' +
      'json|csv|pdf. An employee sees deliveries and tips only (wages are paid by payroll).',
  })
  async getStatement(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => courierStatementQuery.parse(query));
    let day: Temporal.PlainDate | undefined;
    try {
      day = input.day === undefined ? undefined : Temporal.PlainDate.from(input.day);
    } catch {
      throw fail(400, 'validation.failed', { fields: [{ path: 'day', code: 'invalid_date' }] });
    }
    const statement = answer(
      await this.statement.execute(context, {
        period: input.period,
        ...(day === undefined ? {} : { day }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    if (input.format === 'json') return statementBody(statement);
    const name = `statement-${statement.period.kind}-${statement.period.firstDay.toString()}`;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (input.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
      return statementCsv(statement);
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
    return statementPdf(statement);
  }

  @Get('deliveries/:deliveryId/pay')
  @ReadsSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'What one of the courier’s deliveries paid, part by part' })
  async getDeliveryPay(@Call() context: CallContext, @Param('deliveryId') id: string) {
    const deliveryId = parsed(() => DELIVERY_ID_PARAM.parse(id));
    const pay = answer(await this.deliveryPay.execute(context, { deliveryId }));
    const { earning } = pay.delivery;
    return {
      deliveryId: pay.delivery.deliveryId,
      deliveredAt: pay.delivery.deliveredAt.toString(),
      vehicle: pay.delivery.vehicle,
      distanceMetres: pay.delivery.distanceMetres,
      paidWaitingMinutes: pay.delivery.paidWaitingMinutes,
      parts: {
        base: moneyBody(earning.base),
        distance: moneyBody(earning.distance),
        coldChain: moneyBody(earning.coldChain),
        waiting: moneyBody(earning.waiting),
        boost: moneyBody(earning.boost),
      },
      earning: moneyBody(earning.total),
      tax: moneyBody(pay.tax),
      tip: moneyBody(pay.tip),
      reversed: moneyBody(pay.reversed),
      total: moneyBody(pay.total),
    };
  }

  @Get('summary')
  @ReadsSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "The courier's earnings today and this week, and today's deliveries",
    description: 'Days and weeks (from Monday) are local to the Market. Money is minor units.',
  })
  async getSummary(@Call() context: CallContext) {
    const found = answer(await this.summary.execute(context, {}));
    return {
      today: moneyBody(found.today),
      week: moneyBody(found.week),
      deliveriesToday: found.deliveriesToday,
    };
  }

  @Get('balance')
  @ReadsSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "The courier's balance and latest ledger entries, newest first" })
  async getBalance(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => statementQuery.parse(query));
    const found = answer(await this.balance.execute(context, input));
    return {
      balance: {
        amount: moneyBody(found.balance.amount),
        tax: moneyBody(found.balance.tax),
        total: moneyBody(found.balance.total),
      },
      entries: found.entries.map(entryBody),
    };
  }

  @Post('onboarding-link')
  @HttpCode(200)
  @ReadsSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: "A short-lived link to the payment provider's onboarding of the courier's account",
    description:
      'Contractors only (409 `payouts.not-a-contractor`). Creates the connected account on the ' +
      'first call; 503 `payouts.provider-unavailable` when no provider is configured.',
  })
  async onboardingLink(@Call() context: CallContext) {
    const link = answer(await this.onboarding.execute(context, {}));
    return { url: link.url, expiresAt: link.expiresAt.toString() };
  }
}

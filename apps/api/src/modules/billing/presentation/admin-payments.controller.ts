import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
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
  ChargeStatementNow,
  DecidePaymentApproval,
  ListCharges,
  ListPaymentApprovals,
  RequestMarkPaid,
  RequestRefund,
  RequestTermsChange,
  TopUpWallet,
  WithdrawPaymentApproval,
} from '../application/use-cases/charges.use-case';
import {
  AttachPaymentMethod,
  ListPaymentAccounts,
  OpenPaymentAccount,
  RefreshPaymentMethods,
  RemovePaymentMethod,
  SetCreditHold,
  SetDefaultPaymentMethod,
  StartMethodSetup,
  ViewPaymentAccount,
} from '../application/use-cases/mandates.use-case';
import { answer, fail, parsed } from './billing-http';
import {
  accountDetailBody,
  accountRowBody,
  approvalBody,
  chargeBody,
  setupBody,
} from './payments-http';
import {
  accountListQuery,
  approvalListQuery,
  attachMethodBody,
  chargeListQuery,
  creditHoldBody,
  decisionBody,
  markPaidBody,
  openAccountBody,
  PATH_ID,
  refundRequestBody,
  termsRequestBody,
  topUpBody,
} from './payments.schemas';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/** A path id: a malformed one answers as the missing thing it names. */
function idOf(raw: string, missing: string): string {
  if (!PATH_ID.safeParse(raw).success) throw fail(404, missing);
  return raw.toLowerCase();
}
const merchantOf = (raw: string) => idOf(raw, 'payments.account-not-found');

/**
 * How merchants pay Drive (package 105), for operators (admin cookie session; a POST or DELETE
 * needs the CSRF token). Reading needs `billing.payment.view`; accounts, methods and the credit
 * hold `billing.payment.manage`; charging now and top-ups the protected `billing.payment.charge`;
 * refunds, terms and statements paid outside Drive are asked for and decided by two admins with
 * the protected `billing.payment.approve`. Wire shapes: `contracts/payments-http.ts`.
 */
@ApiTags('billing')
@RoutePopulation('admin')
@Controller('billing/admin/payments')
export class AdminPaymentsController {
  constructor(
    private readonly listAccounts: ListPaymentAccounts,
    private readonly viewAccount: ViewPaymentAccount,
    private readonly openAccount: OpenPaymentAccount,
    private readonly startSetup: StartMethodSetup,
    private readonly attachMethod: AttachPaymentMethod,
    private readonly refreshMethods: RefreshPaymentMethods,
    private readonly setDefault: SetDefaultPaymentMethod,
    private readonly removeMethod: RemovePaymentMethod,
    private readonly setHold: SetCreditHold,
    private readonly topUp: TopUpWallet,
    private readonly requestTerms: RequestTermsChange,
    private readonly listCharges: ListCharges,
    private readonly chargeNow: ChargeStatementNow,
    private readonly requestMarkPaid: RequestMarkPaid,
    private readonly requestRefund: RequestRefund,
    private readonly listApprovals: ListPaymentApprovals,
    private readonly decide: DecidePaymentApproval,
    private readonly withdraw: WithdrawPaymentApproval,
  ) {}

  @Get('accounts')
  @ReadsSession()
  @ApiOperation({ summary: 'Payment accounts, held first (at most 500)' })
  async accounts(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => accountListQuery.parse(query));
    const accounts = answer(
      await this.listAccounts.execute(
        context,
        input.held === undefined ? {} : { held: input.held },
      ),
    );
    res.setHeader('Cache-Control', 'no-store');
    return { accounts: accounts.map(accountRowBody) };
  }

  @Post('accounts')
  @HttpCode(201)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: "Open a merchant's payment account on the Market's defaults (audited)" })
  async open(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => openAccountBody.parse(body));
    const detail = answer(await this.openAccount.execute(context, input));
    res.setHeader('Cache-Control', 'no-store');
    return accountDetailBody(detail);
  }

  @Get('accounts/:merchantId')
  @ReadsSession()
  @ApiOperation({ summary: 'One account: methods, wallet, charges, requests' })
  async account(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const detail = answer(await this.viewAccount.execute(context, { merchantId: merchantOf(raw) }));
    res.setHeader('Cache-Control', 'no-store');
    return accountDetailBody(detail);
  }

  @Post('accounts/:merchantId/method-setup')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: "Start adding a method at the gateway's page or card form (audited)" })
  async setup(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const started = answer(await this.startSetup.execute(context, { merchantId: merchantOf(raw) }));
    res.setHeader('Cache-Control', 'no-store');
    return { setup: setupBody(started.setup) };
  }

  @Post('accounts/:merchantId/methods')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: "Save a method from the gateway card form's token (audited)" })
  async attach(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const merchantId = merchantOf(raw);
    const input = parsed(() => attachMethodBody.parse(body));
    const detail = answer(
      await this.attachMethod.execute(context, { merchantId, sourceToken: input.sourceToken }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return accountDetailBody(detail);
  }

  @Post('accounts/:merchantId/methods/refresh')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: "Read the account's methods again from the gateway" })
  async refresh(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const detail = answer(
      await this.refreshMethods.execute(context, { merchantId: merchantOf(raw) }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return accountDetailBody(detail);
  }

  @Post('accounts/:merchantId/methods/:methodId/default')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Make a method the one charges use (audited)' })
  async makeDefault(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Param('methodId') method: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const detail = answer(
      await this.setDefault.execute(context, {
        merchantId: merchantOf(raw),
        methodId: idOf(method, 'payments.method-not-found'),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return accountDetailBody(detail);
  }

  @Delete('accounts/:merchantId/methods/:methodId')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Remove a saved method at the gateway and here (audited)' })
  async remove(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Param('methodId') method: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const detail = answer(
      await this.removeMethod.execute(context, {
        merchantId: merchantOf(raw),
        methodId: idOf(method, 'payments.method-not-found'),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return accountDetailBody(detail);
  }

  @Post('accounts/:merchantId/credit-hold')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: "Hold or release a merchant's bookings, or let the rules decide (audited)",
  })
  async hold(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const merchantId = merchantOf(raw);
    const input = parsed(() => creditHoldBody.parse(body));
    const detail = answer(
      await this.setHold.execute(context, { merchantId, hold: input.hold, reason: input.reason }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return accountDetailBody(detail);
  }

  @Post('accounts/:merchantId/top-ups')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: "Top up a prepaid wallet with the merchant's default method (audited)" })
  async topUpWallet(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const merchantId = merchantOf(raw);
    const input = parsed(() => topUpBody.parse(body));
    const charge = answer(await this.topUp.execute(context, { merchantId, amount: input.amount }));
    res.setHeader('Cache-Control', 'no-store');
    return chargeBody(charge);
  }

  @Post('accounts/:merchantId/terms-requests')
  @HttpCode(201)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Ask a second admin to change terms, limit, automatic charge or gateway',
  })
  async terms(
    @Call() context: CallContext,
    @Param('merchantId') raw: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const merchantId = merchantOf(raw);
    const input = parsed(() => termsRequestBody.parse(body));
    const approval = answer(await this.requestTerms.execute(context, { merchantId, ...input }));
    res.setHeader('Cache-Control', 'no-store');
    return approvalBody(approval);
  }

  @Get('charges')
  @ReadsSession()
  @ApiOperation({ summary: 'Charges, newest first (at most 200)' })
  async charges(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => chargeListQuery.parse(query));
    const charges = answer(
      await this.listCharges.execute(context, {
        ...(input.merchantId === undefined ? {} : { merchantId: input.merchantId }),
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.overpaid === true ? { overpaid: true } : {}),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return { charges: charges.map(chargeBody) };
  }

  @Post('statements/:statementId/charge')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: "Charge an issued statement now with the merchant's default method (audited)",
  })
  async charge(
    @Call() context: CallContext,
    @Param('statementId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const statementId = idOf(raw, 'statement.not-found');
    const charge = answer(await this.chargeNow.execute(context, { statementId }));
    res.setHeader('Cache-Control', 'no-store');
    return chargeBody(charge);
  }

  @Post('statements/:statementId/mark-paid-requests')
  @HttpCode(201)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Ask a second admin to record a statement as paid outside Drive' })
  async markPaid(
    @Call() context: CallContext,
    @Param('statementId') raw: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const statementId = idOf(raw, 'statement.not-found');
    const input = parsed(() => markPaidBody.parse(body));
    const approval = answer(await this.requestMarkPaid.execute(context, { statementId, ...input }));
    res.setHeader('Cache-Control', 'no-store');
    return approvalBody(approval);
  }

  @Post('charges/:chargeId/refund-requests')
  @HttpCode(201)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Ask a second admin to refund part or all of a paid charge' })
  async refund(
    @Call() context: CallContext,
    @Param('chargeId') raw: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const chargeId = idOf(raw, 'payments.charge-not-found');
    const input = parsed(() => refundRequestBody.parse(body));
    const approval = answer(await this.requestRefund.execute(context, { chargeId, ...input }));
    res.setHeader('Cache-Control', 'no-store');
    return approvalBody(approval);
  }

  @Get('approvals')
  @ReadsSession()
  @ApiOperation({ summary: 'Two-admin money requests, newest first (at most 200)' })
  async approvals(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parsed(() => approvalListQuery.parse(query));
    const approvals = answer(
      await this.listApprovals.execute(context, {
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.merchantId === undefined ? {} : { merchantId: input.merchantId }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return { approvals: approvals.map(approvalBody) };
  }

  @Post('approvals/:approvalId/decision')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: "Approve or reject another admin's request; approving runs it (audited)",
  })
  async decision(
    @Call() context: CallContext,
    @Param('approvalId') raw: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const approvalId = idOf(raw, 'payments.approval-not-found');
    const input = parsed(() => decisionBody.parse(body));
    const decided = answer(
      await this.decide.execute(context, {
        approvalId,
        decision: input.decision,
        note: input.note ?? null,
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return approvalBody(decided.approval);
  }

  @Post('approvals/:approvalId/withdraw')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Withdraw your own pending request (audited)' })
  async withdrawApproval(
    @Call() context: CallContext,
    @Param('approvalId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const approvalId = idOf(raw, 'payments.approval-not-found');
    const approval = answer(await this.withdraw.execute(context, { approvalId }));
    res.setHeader('Cache-Control', 'no-store');
    return approvalBody(approval);
  }
}

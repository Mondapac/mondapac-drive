import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  ApproveMerchant,
  DeclineMerchant,
  InviteMerchantOwner,
  ResetPortalSecondFactor,
  ListMerchantsForReview,
} from '../application/use-cases/portal-review.use-case';
import { MERCHANT_STATES, type MerchantStateCode } from '../domain/merchant';
import { adminClient, adminFailure } from './admin.answer';
import { fail } from './http-body';
import { portalBody, portalId, settle } from './portal.answer';
import { declineBody, emailBody, inviteOwnerBody } from './portal.schemas';

/** The admin's review of outside stores (package 106). */
@ApiTags('merchant-portal')
@RoutePopulation('admin')
@Controller('merchant-portal/admin')
export class PortalReviewController {
  readonly #logger = new Logger('PortalReviewController');

  constructor(
    private readonly list: ListMerchantsForReview,
    private readonly approve: ApproveMerchant,
    private readonly decline: DeclineMerchant,
    private readonly inviteOwner: InviteMerchantOwner,
    private readonly resetFactor: ResetPortalSecondFactor,
  ) {}

  @Get('merchants')
  @ReadsSession()
  @ApiOperation({ summary: 'Stores by state, with the owner address' })
  async merchants(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query('state') state: unknown,
  ) {
    const known = (MERCHANT_STATES as readonly unknown[]).includes(state);
    let outcome: object | HttpException;
    if (state !== undefined && !known) {
      outcome = fail(400, 'validation.failed', { fields: [{ path: 'state', code: 'format' }] });
    } else {
      const result = await this.list.execute(context, {
        state: known ? (state as MerchantStateCode) : null,
      });
      response.setHeader('Cache-Control', 'no-store');
      outcome = result.ok
        ? {
            items: result.value.items.map((m) => ({ ...m, createdAt: m.createdAt.toString() })),
          }
        : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.admin.merchants', context, outcome);
  }

  @Post('merchants/:id/approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Approve a store waiting for approval' })
  async approveStore(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') raw: string,
  ) {
    const id = portalId(raw);
    let outcome: object | HttpException;
    if (id instanceof HttpException) outcome = id;
    else {
      const result = await this.approve.execute(context, { merchantId: id as Id<'Merchant'> });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.admin.approve', context, outcome);
  }

  @Post('merchants/:id/decline')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Decline a sign-up, with the reason the store sees' })
  async declineStore(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    const id = portalId(raw);
    const input = portalBody(request, body, declineBody);
    let outcome: object | HttpException;
    if (id instanceof HttpException) outcome = id;
    else if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.decline.execute(context, {
        merchantId: id as Id<'Merchant'>,
        reason: input.reason,
      });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.admin.decline', context, outcome);
  }

  @Post('merchants/:id/invite-owner')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({ summary: "Invite a store's owner" })
  async invite(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    const id = portalId(raw);
    const input = portalBody(request, body, inviteOwnerBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (id instanceof HttpException) outcome = id;
    else if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.inviteOwner.execute(context, {
        merchantId: id as Id<'Merchant'>,
        ...input,
        origin: client.origin,
      });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.admin.invite-owner', context, outcome);
  }

  @Post('merchants/:id/reset-second-factor')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: "Turn off a store person's second factor and end their sessions" })
  async resetSecondFactor(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('id') raw: string,
    @Body() body: unknown,
  ) {
    const id = portalId(raw);
    const input = portalBody(request, body, emailBody);
    let outcome: object | HttpException;
    if (id instanceof HttpException) outcome = id;
    else if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.resetFactor.execute(context, {
        merchantId: id as Id<'Merchant'>,
        email: input.email,
      });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.admin.reset-second-factor', context, outcome);
  }
}

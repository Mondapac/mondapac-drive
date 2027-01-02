import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import {
  AcceptMerchantInvitation,
  MerchantSignUp,
  VerifyMerchantEmail,
  ViewPortalConfig,
} from '../application/use-cases/portal-onboarding.use-case';
import { adminClient, adminFailure } from './admin.answer';
import { portalBody, settle } from './portal.answer';
import { acceptBody, signUpBody, verifyBody } from './portal.schemas';

/** Sign-up, email verification and invitations of the merchant portal (package 106). */
@ApiTags('merchant-portal')
@RoutePopulation('merchant-user')
@Controller('merchant-portal/public')
export class PortalPublicController {
  readonly #logger = new Logger('PortalPublicController');

  constructor(
    private readonly viewConfig: ViewPortalConfig,
    private readonly signUp: MerchantSignUp,
    private readonly verify: VerifyMerchantEmail,
    private readonly accept: AcceptMerchantInvitation,
  ) {}

  @Get('config')
  @ApiOperation({ summary: 'The sign-up mode, business number rule and second factor setting' })
  async config(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    const result = await this.viewConfig.execute(context, {});
    const outcome = result.ok ? result.value : adminFailure(response, result.error);
    return settle<object>(this.#logger, 'merchant-portal.config', context, outcome);
  }

  @Post('sign-up')
  @HttpCode(202)
  @RateLimit('anonymous-identity')
  @ApiOperation({ summary: 'A store signs up; one answer whether or not the address exists' })
  async signUpStore(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, signUpBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.signUp.execute(context, {
        ...input,
        businessNumber: input.businessNumber ?? null,
        phone: input.phone ?? null,
        origin: client.origin,
      });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.sign-up', context, outcome);
  }

  @Post('verify-email')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({ summary: 'Use the mailed verification link' })
  async verifyEmail(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, verifyBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.verify.execute(context, { ...input, origin: client.origin });
      outcome = result.ok
        ? { merchantState: result.value.merchantState }
        : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.verify-email', context, outcome);
  }

  @Post('accept-invitation')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({ summary: "Join a store's team with the mailed invitation" })
  async acceptInvitation(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, acceptBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.accept.execute(context, { ...input, client });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.accept-invitation', context, outcome);
  }
}

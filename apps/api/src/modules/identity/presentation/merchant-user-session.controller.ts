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
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { csrfTokenFor } from '../../../platform/call-context/csrf';
import { clearedSessionCookie, sessionCookie } from '../../../platform/call-context/session-cookie';
import { SessionCsrfToken } from '../../../platform/call-context/session-csrf-token';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { DescribeActor } from '../application/use-cases/describe-actor.use-case';
import { ViewPortalAccount } from '../application/use-cases/portal-account.use-case';
import {
  ConfirmPortalSecondFactor,
  RemovePortalSecondFactor,
  StartPortalSecondFactor,
} from '../application/use-cases/portal-second-factor.use-case';
import {
  CompletePortalSignIn,
  SignInMerchantUser,
} from '../application/use-cases/portal-sign-in.use-case';
import { RequestPasswordReset } from '../application/use-cases/request-password-reset.use-case';
import { ResetPassword } from '../application/use-cases/reset-password.use-case';
import { SignOut } from '../application/use-cases/sign-out.use-case';
import { adminClient, adminFailure } from './admin.answer';
import { fail } from './http-body';
import { portalBody, settle } from './portal.answer';
import {
  codeBody,
  passwordBody,
  emailBody,
  resetBody,
  secondFactorSignInBody,
  signInBody,
} from './portal.schemas';

/**
 * The merchant portal's session routes (package 106): the people of an outside store sign in to
 * the panel app with a cookie session. Anonymous routes are rate limited; the session cookie is
 * never persistent; no route logs an address, a password, a code or a token.
 */
@ApiTags('identity')
@RoutePopulation('merchant-user')
@Controller('identity/merchant-user')
export class MerchantUserSessionController {
  readonly #logger = new Logger('MerchantUserSessionController');

  constructor(
    private readonly signInUser: SignInMerchantUser,
    private readonly completeSignIn: CompletePortalSignIn,
    private readonly signOut: SignOut,
    private readonly describeActor: DescribeActor,
    private readonly viewAccount: ViewPortalAccount,
    private readonly startFactor: StartPortalSecondFactor,
    private readonly confirmFactor: ConfirmPortalSecondFactor,
    private readonly removeFactor: RemovePortalSecondFactor,
    private readonly requestReset: RequestPasswordReset,
    private readonly resetPassword: ResetPassword,
  ) {}

  @Post('sign-in')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({ summary: "A store user's password step" })
  async signIn(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, signInBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.signInUser.execute(context, { ...input, client });
      response.setHeader('Cache-Control', 'no-store');
      if (!result.ok) outcome = adminFailure(response, result.error);
      else if (result.value.code === 'second-factor.locked') {
        outcome = adminFailure(response, result.value);
      } else if (result.value.code === 'second-factor-required') {
        outcome = { code: result.value.code, challengeId: result.value.challengeToken };
      } else {
        outcome = this.open(context, response, result.value.token);
      }
    }
    return settle(this.#logger, 'identity.portal-sign-in', context, outcome);
  }

  @Post('sign-in/second-factor')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({ summary: "A store user's code step" })
  async secondStep(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, secondFactorSignInBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.completeSignIn.execute(context, {
        challengeToken: input.challengeId,
        code: input.code,
        client,
      });
      response.setHeader('Cache-Control', 'no-store');
      outcome = result.ok
        ? this.open(context, response, result.value.token)
        : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'identity.portal-second-step', context, outcome);
  }

  @Post('sign-out')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Sign out of the current portal session' })
  async signOutOfSession(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.signOut.execute(context, {});
    const outcome = result.ok ? result.value : adminFailure(response, result.error);
    if (result.ok) {
      response.setHeader(
        'Set-Cookie',
        clearedSessionCookie('merchant-user', context.market.marketId),
      );
    }
    return settle<object>(this.#logger, 'identity.portal-sign-out', context, outcome);
  }

  @Get('session')
  @ReadsSession()
  @ApiOperation({ summary: 'The signed-in store user, their store role and the CSRF token' })
  async session(
    @Call() context: CallContext,
    @SessionCsrfToken() csrfToken: string | null,
    @Res({ passthrough: true }) response: Response,
  ) {
    const described = await this.describeActor.execute(context, {});
    let outcome: object | HttpException;
    if (!described.ok) outcome = adminFailure(response, described.error);
    else {
      const view = await this.viewAccount.execute(context, {});
      const summary = described.value;
      if (!view.ok) outcome = adminFailure(response, view.error);
      else if (csrfToken === null || summary.population !== 'merchant-user') {
        outcome = fail(ACCESS_DENIED_STATUS['access.denied'], 'access.denied');
      } else {
        response.setHeader('Cache-Control', 'no-store');
        outcome = {
          accountId: summary.accountId,
          displayName: summary.displayName,
          email: summary.email,
          timezone: summary.timezone,
          locale: summary.locale,
          csrfToken,
          merchantId: summary.merchantId,
          role: view.value.role,
          secondFactor: view.value.secondFactor,
        };
      }
    }
    return settle(this.#logger, 'identity.portal-session', context, outcome);
  }

  @Post('second-factor/enrol')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Start enrolling an authenticator app; the secret is shown once' })
  async enrol(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, passwordBody);
    const client = adminClient(request);
    response.setHeader('Cache-Control', 'no-store');
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.startFactor.execute(context, {
        password: input.password,
        origin: client.origin,
      });
      outcome = result.ok
        ? { otpauthUri: result.value.otpauthUri, secret: result.value.secret }
        : adminFailure(response, result.error);
    }
    return settle<object>(this.#logger, 'identity.portal-factor-enrol', context, outcome);
  }

  @Post('second-factor/confirm')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Activate the factor with its first code; recovery codes, once' })
  async confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, codeBody);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.confirmFactor.execute(context, input);
      response.setHeader('Cache-Control', 'no-store');
      outcome = result.ok
        ? { recoveryCodes: result.value.recoveryCodes }
        : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'identity.portal-factor-confirm', context, outcome);
  }

  @Post('second-factor/remove')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Turn the second factor off with a code or a recovery code' })
  async remove(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, codeBody);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.removeFactor.execute(context, input);
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'identity.portal-factor-remove', context, outcome);
  }

  @Post('password-reset')
  @HttpCode(202)
  @RateLimit('anonymous-identity')
  @ApiOperation({ summary: 'Ask for a reset link; one answer for every address' })
  async passwordReset(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, emailBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.requestReset.execute(context, {
        population: 'merchant-user',
        email: input.email,
        origin: client.origin,
      });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'identity.portal-password-reset', context, outcome);
  }

  @Post('password-reset/confirm')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({ summary: 'Set a new password with a reset link; every session ends' })
  async passwordResetConfirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, resetBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.resetPassword.execute(context, {
        population: 'merchant-user',
        ...input,
        client,
      });
      response.setHeader('Cache-Control', 'no-store');
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'identity.portal-password-reset-confirm', context, outcome);
  }

  private open(context: CallContext, response: Response, token: string) {
    response.setHeader(
      'Set-Cookie',
      sessionCookie('merchant-user', context.market.marketId, token, null),
    );
    return { code: 'signed-in', csrfToken: csrfTokenFor(token) };
  }
}

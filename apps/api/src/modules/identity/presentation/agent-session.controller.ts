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
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Request, Response } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER, csrfTokenFor } from '../../../platform/call-context/csrf';
import { clearedSessionCookie, sessionCookie } from '../../../platform/call-context/session-cookie';
import { SessionCsrfToken } from '../../../platform/call-context/session-csrf-token';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { DescribeActor } from '../application/use-cases/describe-actor.use-case';
import { SignInAgent } from '../application/use-cases/sign-in-agent.use-case';
import { SignOut } from '../application/use-cases/sign-out.use-case';
import { adminBody, adminClient, adminFailure } from './admin.answer';
import { AgentSessionSummary, AgentSignedIn, AgentSignInRequest } from './agent.dto';
import { ApiErrorBody, SignedOut } from './api-error.dto';
import { fail } from './http-body';

/**
 * The agent portal's session routes (handoff 56): an agent (marketer) signs in to the portal in
 * the panel app with a cookie session, like an admin, but with no second factor yet. JSON only,
 * with a closed body.
 *
 * - `POST sign-in` (anonymous): email and password; the token goes into the session cookie
 *   (never persistent) and the answer holds the CSRF token.
 * - `POST sign-out`: revokes the cookie's session and clears it.
 * - `GET session`: the account's id, name, address, preferences and the CSRF token.
 *
 * An agent account is opened by the agent hub's join (`POST /agents/join`), never here. Every
 * route logs its outcome code with the correlation id; never the email, the password or a token.
 */
@ApiTags('identity')
@RoutePopulation('agent')
@Controller('identity/agent')
export class AgentSessionController {
  readonly #logger = new Logger('AgentSessionController');

  constructor(
    private readonly signInAgent: SignInAgent,
    private readonly describeActor: DescribeActor,
    private readonly signOut: SignOut,
  ) {}

  @Post('sign-in')
  @HttpCode(200)
  @RateLimit('anonymous-identity')
  @ApiOperation({
    summary: "An agent's sign-in to the agent portal",
    description:
      'An unknown address, a wrong password and an account of another type or Market all ' +
      'answer credentials.invalid. On success the session cookie is set. Not cached.',
  })
  @ApiBody({ type: AgentSignInRequest })
  @ApiOkResponse({ type: AgentSignedIn })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: 'credentials.invalid' })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'account.disabled; request.csrf' })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'Not application/json' })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'request.throttled (details.retryAfterSeconds, Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'request.busy or access.unavailable',
  })
  async signIn(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<AgentSignedIn> {
    const input = adminBody(request, body, ['email', 'password'] as const);
    const client = input instanceof HttpException ? input : adminClient(request);
    let outcome: AgentSignedIn | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.signInAgent.execute(context, { ...input, client });
      response.setHeader('Cache-Control', 'no-store');
      if (!result.ok) outcome = adminFailure(response, result.error);
      else {
        response.setHeader(
          'Set-Cookie',
          sessionCookie('agent', context.market.marketId, result.value.token, null),
        );
        outcome = { code: 'signed-in', csrfToken: csrfTokenFor(result.value.token) };
      }
    }
    return this.settle('identity.agent-sign-in', context, outcome);
  }

  @Post('sign-out')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Sign out of the current agent session',
    description: 'Revokes the session of the cookie and clears the cookie.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiOkResponse({ type: SignedOut })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'request.csrf or access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async signOutOfSession(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SignedOut> {
    const result = await this.signOut.execute(context, {});
    const outcome = result.ok ? result.value : adminFailure(response, result.error);
    if (result.ok) {
      response.setHeader('Set-Cookie', clearedSessionCookie('agent', context.market.marketId));
    }
    return this.settle('identity.agent-sign-out', context, outcome);
  }

  @Get('session')
  @ReadsSession()
  @ApiOperation({
    summary: 'The signed-in agent account',
    description: 'Its id, name, address and preferences, and the CSRF token. Not cached.',
  })
  @ApiOkResponse({ type: AgentSessionSummary })
  @ApiUnauthorizedResponse({
    type: ApiErrorBody,
    description: 'session.invalid (the cookie is cleared) or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async session(
    @Call() context: CallContext,
    @SessionCsrfToken() csrfToken: string | null,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AgentSessionSummary> {
    const result = await this.describeActor.execute(context, {});
    let outcome: AgentSessionSummary | HttpException;
    if (!result.ok) outcome = adminFailure(response, result.error);
    else {
      const summary = result.value;
      if (
        csrfToken === null ||
        summary.population !== 'agent' ||
        summary.displayName === null ||
        summary.email === null
      ) {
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
        };
      }
    }
    this.settle(
      'identity.agent-session',
      context,
      outcome instanceof HttpException ? outcome : { code: 'described' },
    );
    return outcome as AgentSessionSummary;
  }

  /** Logs the outcome code with the correlation id, then answers or throws. */
  private settle<T extends object>(
    msg: string,
    context: CallContext,
    outcome: T | HttpException,
  ): T {
    this.#logger.log({
      msg,
      outcome:
        outcome instanceof HttpException
          ? (outcome.getResponse() as { code: string }).code
          : ((outcome as { code?: string }).code ?? 'ok'),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}

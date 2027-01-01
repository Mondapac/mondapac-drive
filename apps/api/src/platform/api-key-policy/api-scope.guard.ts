import {
  applyDecorators,
  HttpException,
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { callContextOf } from '../call-context/call-context.decorator';
import { API_KEY_POLICY, type ApiKeyPolicy } from './api-key-policy';

export const API_SCOPE = 'drive:api-scope';
export const API_KEY_GATED_IN_HANDLER = 'drive:api-key-gated-in-handler';

/**
 * A merchant controller whose handlers run the merchant API gate themselves (`/v1`); the start-up
 * route check then accepts its routes without {@link RequiresApiScope}.
 */
export const GatesApiKeysInHandler = () => SetMetadata(API_KEY_GATED_IN_HANDLER, true);

interface ScopeMetadata {
  readonly scope: string;
  /** The body field holding a webhook URL to check against the host allow-list. */
  readonly webhookUrlField?: string;
}

/**
 * Runs the merchant API policy before a merchant-population route: an API key must hold `scope`
 * and pass the Market's switch and its own limit. Only merchant actors are checked; the route's
 * use case still runs its own access rule.
 */
@Injectable()
export class ApiScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(API_KEY_POLICY) private readonly policy: ApiKeyPolicy,
  ) {}

  async canActivate(execution: ExecutionContext): Promise<boolean> {
    const metadata = this.reflector.get<ScopeMetadata | undefined>(
      API_SCOPE,
      execution.getHandler(),
    );
    if (metadata === undefined) return true;
    const http = execution.switchToHttp();
    const request = http.getRequest<{ id?: unknown; body?: unknown }>();
    const context = callContextOf(request);
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'merchant') {
      return true;
    }
    const webhookUrl = urlOf(request.body, metadata.webhookUrlField);
    const admission = await this.policy.admit(context, {
      scope: metadata.scope,
      legacyRoute: true,
      ...(webhookUrl === undefined ? {} : { webhookUrl }),
    });
    if (admission.ok) return true;
    if (admission.retryAfterSeconds !== undefined) {
      http.getResponse<Response>().setHeader('Retry-After', String(admission.retryAfterSeconds));
    }
    throw new HttpException(
      { statusCode: admission.status, code: admission.code, message: admission.message },
      admission.status,
    );
  }
}

function urlOf(body: unknown, field: string | undefined): string | undefined {
  if (field === undefined || typeof body !== 'object' || body === null) return undefined;
  const value = (body as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : undefined;
}

/** The route needs the API key scope `scope` (`webhookUrlField`: the body's webhook URL field). */
export function RequiresApiScope(scope: string, options: { webhookUrlField?: string } = {}) {
  const metadata: ScopeMetadata =
    options.webhookUrlField === undefined
      ? { scope }
      : { scope, webhookUrlField: options.webhookUrlField };
  return applyDecorators(SetMetadata(API_SCOPE, metadata), UseGuards(ApiScopeGuard));
}

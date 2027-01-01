import type { CallContext } from '@mondapac-drive/shared-kernel';
import type {
  ApiKeyAdmission,
  ApiKeyPolicy,
  ApiKeyRequest,
} from '../../../platform/api-key-policy';
import type { AuthoriseApiCall } from '../application/use-cases/api-access.use-case';
import { isApiScope } from '../domain/scopes';
import { webhookHostAllowed } from '../domain/settings';
import { statusOf } from './v1-http';

/**
 * The merchant API policy of the older merchant routes (`/delivery/...`,
 * `/notifications/webhook-subscriptions`, Hassan H1): the same gate as `/v1`, so a key's scope,
 * the Market's API switch, the key's limit and the webhook host allow-list hold on every route.
 */
export class MerchantApiKeyPolicy implements ApiKeyPolicy {
  constructor(private readonly authorise: AuthoriseApiCall) {}

  async admit(context: CallContext, request: ApiKeyRequest): Promise<ApiKeyAdmission> {
    if (!isApiScope(request.scope)) {
      return refused('api.scope-missing', `Unknown scope ${request.scope}`);
    }
    const result = await this.authorise.execute(context, {
      scope: request.scope,
      legacyRoute: request.legacyRoute === true,
    });
    if (!result.ok) {
      const error: { code: string; message?: string; retryAfterSeconds?: number } = result.error;
      const base = refused(error.code, error.message ?? error.code);
      return error.retryAfterSeconds === undefined
        ? base
        : { ...base, retryAfterSeconds: error.retryAfterSeconds };
    }
    if (request.webhookUrl !== undefined) {
      let host: string;
      try {
        host = new URL(request.webhookUrl).hostname;
      } catch {
        return refused('webhook-url.invalid', 'The webhook URL is not a URL');
      }
      if (!webhookHostAllowed(host, result.value.webhookHosts)) {
        return refused('webhook.host-not-allowed', 'The webhook host is not allowed here');
      }
    }
    return { ok: true };
  }
}

function refused(code: string, message: string) {
  return { ok: false as const, status: statusOf(code), code, message };
}

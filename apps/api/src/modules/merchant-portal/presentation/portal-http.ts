import { HttpException } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac-drive/shared-kernel';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  MERCHANT_PORTAL_CLOSED,
  type MerchantPortalConfig,
} from '../../../platform/market-config/merchant-portal-config';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'delivery.not-found': 404,
  'delivery.conflict': 409,
  'delivery.event-not-allowed': 403,
  'quote.price-changed': 409,
  'address.geocoding-unavailable': 503,
  'tracking.page-unknown': 503,
  'webhook-subscription.not-found': 404,
  'webhook-subscription.limit': 409,
  'proof.not-delivered': 404,
  ...ACCESS_DENIED_STATUS,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

export function answer<T>(result: Result<T, { readonly code: string }>): T {
  if (result.ok) return result.value;
  const { error } = result;
  const message = 'message' in error ? { message: error.message } : undefined;
  throw fail(STATUS[error.code] ?? 422, error.code, message);
}

export function parsed<T>(parse: () => T): T {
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

/** The Market's portal settings, run-time overrides included. */
export function portalSettings(
  markets: MarketRegistry,
  context: CallContext,
): MerchantPortalConfig {
  return markets.get(context.market.marketId).merchantPortal ?? MERCHANT_PORTAL_CLOSED;
}

/** Refuses a route of a feature the Market switched off. */
export function requireFeature(
  markets: MarketRegistry,
  context: CallContext,
  feature: keyof MerchantPortalConfig['features'],
): void {
  if (!portalSettings(markets, context).features[feature]) throw fail(403, 'feature.disabled');
}

import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { API_SCOPES, type ApiScope } from './scopes';

/** The audit's codes are lower-case words with dashes: `quotes:write` is audited `quotes-write`. */
export const AUDITED_SCOPES = API_SCOPES.map((scope) =>
  scope.replace(':', '-'),
) as readonly string[];

export function auditedScope(scope: ApiScope): string {
  return scope.replace(':', '-');
}

// What merchant-api audits: an admin setting the scopes and limit of a merchant API key.
// Target: the key (its identity session id). The key itself is never audited.

/** An admin set the scopes and request limit of a merchant API key. */
export const keyProfileSetAudit = defineAuditAction({
  action: 'merchant-api.key-profile.set',
  targetType: 'merchant-api.key',
  actors: ['authenticated'],
  after: {
    merchantId: auditField.id(),
    scopes: auditField.listOf(
      auditField.enumOf(AUDITED_SCOPES as readonly [string, ...string[]]),
      API_SCOPES.length,
    ),
    /** 0: the Market's default. */
    requestsPerMinute: auditField.integer(),
  },
});

export const MERCHANT_API_AUDIT_ACTIONS = [keyProfileSetAudit] as const;

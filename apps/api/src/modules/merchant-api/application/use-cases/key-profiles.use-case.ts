import { err, ok, parseId } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MERCHANT_API_KEY_ISSUE, MERCHANT_VIEW } from '../../../identity';
import { auditedScope, keyProfileSetAudit } from '../../domain/audit-actions';
import { checkProfile, normaliseScopes, type KeyProfile } from '../../domain/key-profile';
import type { ApiScope } from '../../domain/scopes';
import type { MerchantApiDependencies } from '../dependencies';

// The admin side of key profiles (package 104): an operator reads the scopes and limits of a
// merchant's keys, and one holding identity's protected key-issue permission sets them. The
// keys themselves stay identity's (issued and revoked in the merchant page).

export interface ProfileFailure {
  readonly code: string;
  readonly message: string;
  readonly fields?: readonly { readonly path: string; readonly code: string }[];
}

const DENIED: ProfileFailure = Object.freeze({ code: 'access.denied', message: 'Not allowed' });

function adminOf(context: CallContext): Id<'Account'> | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
}

export interface MerchantRef {
  readonly merchantId: string;
}

/**
 * The profiles of one merchant's keys. Rule `permissions [identity.merchant.view]`. A key that
 * is not listed holds every scope at the Market's default limit.
 */
export class ListKeyProfiles extends UseCase<MerchantRef, KeyProfile[], ProfileFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'merchant-api.list-key-profiles',
    rule: { kind: 'permissions', allOf: [MERCHANT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantApiDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MerchantRef,
  ): Promise<Result<KeyProfile[], ProfileFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.profiles.listFor(market, input.merchantId)),
      { readOnly: true },
    );
  }
}

export interface SetProfileInput {
  readonly merchantId: string;
  readonly keyId: string;
  readonly scopes: readonly string[];
  readonly requestsPerMinute: number | null;
}

/**
 * Sets the scopes and request limit of one merchant API key. Rule `permissions
 * [identity.merchant-api-key.issue]` (protected: a key acts for the merchant). Validated
 * against the Market's highest limit; audited with the scopes and the limit (0: the default).
 */
export class SetKeyProfile extends UseCase<SetProfileInput, KeyProfile, ProfileFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'merchant-api.set-key-profile',
    rule: { kind: 'permissions', allOf: [MERCHANT_API_KEY_ISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantApiDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SetProfileInput,
  ): Promise<Result<KeyProfile, ProfileFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(DENIED));
    const keyId = parseId<'Session'>(input.keyId);
    const merchantId = parseId<'Merchant'>(input.merchantId);
    if (!keyId.ok || !merchantId.ok) {
      return Promise.resolve(err({ code: 'api-key.unknown', message: 'No such key' }));
    }
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const problems = checkProfile(input, settings.maxRequestsPerMinute);
    if (problems.length > 0) {
      return Promise.resolve(
        err({ code: 'validation.failed', message: 'The profile is not valid', fields: problems }),
      );
    }
    const profile: KeyProfile = {
      keyId: keyId.value,
      merchantId: merchantId.value,
      scopes: normaliseScopes(input.scopes as readonly ApiScope[]),
      requestsPerMinute: input.requestsPerMinute,
      updatedBy: admin,
      updatedAt: this.deps.clock.now(),
    };
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<KeyProfile, ProfileFailure>> => {
        if (!(await this.deps.profiles.save(market, profile))) {
          return err({ code: 'api-key.unknown', message: 'The key belongs to another merchant' });
        }
        await this.deps.audit.record(
          context,
          keyProfileSetAudit.entry(keyId.value, {
            after: {
              merchantId: merchantId.value,
              scopes: profile.scopes.map(auditedScope),
              requestsPerMinute: profile.requestsPerMinute ?? 0,
            },
          }),
        );
        return ok(profile);
      },
    );
  }
}

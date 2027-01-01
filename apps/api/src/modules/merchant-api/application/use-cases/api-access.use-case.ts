import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { API_USE } from '../../contracts/permissions';
import {
  decide,
  fingerprintInput,
  isIdempotencyKey,
  isReplayable,
  type StoredAnswer,
} from '../../domain/idempotency';
import { effectiveLimit, type KeyMode } from '../../domain/key-profile';
import { API_SCOPES, holdsScope, type ApiScope } from '../../domain/scopes';
import type { MerchantApiSettings } from '../../domain/settings';
import type { MerchantApiDependencies } from '../dependencies';

// The gate of every public API v1 request (package 104), after the platform's: the API is on in
// the Market, the key holds the route's scope, and the key is under its request limit. Then the
// idempotency keys of unsafe requests. Logs carry ids and codes only, never a key or a body.

const logger = new Logger('MerchantApiAccess');

export interface ApiRefusal {
  readonly code: string;
  readonly message: string;
  /** Seconds to wait before a retry (429). */
  readonly retryAfterSeconds?: number;
}

const refusal = (code: string, message: string, retryAfterSeconds?: number): ApiRefusal =>
  retryAfterSeconds === undefined ? { code, message } : { code, message, retryAfterSeconds };

const DENIED = refusal('access.denied', 'Only a merchant API key may call the public API');

interface MerchantKey {
  readonly merchantId: Id<'Merchant'>;
  readonly keyId: Id<'Session'>;
}

function merchantKeyOf(context: CallContext): MerchantKey | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'merchant') return null;
  if (actor.merchantId === null) return null;
  return { merchantId: actor.merchantId, keyId: actor.sessionId };
}

/** What the gate learnt about the key: shown by `GET /v1/me` and used by the routes. */
export interface ApiAccess {
  readonly merchantId: string;
  readonly keyId: string;
  readonly mode: KeyMode;
  readonly scopes: readonly ApiScope[];
  /** The key's requests a minute, the count of this minute so far and the seconds left in it. */
  readonly limit: number;
  readonly used: number;
  readonly resetSeconds: number;
  readonly defaultPageSize: number;
  readonly maxPageSize: number;
  readonly webhookHosts: readonly string[];
  readonly plugins: { readonly shopify: boolean; readonly woocommerce: boolean };
}

export interface AuthoriseInput {
  /** The scope the route needs; absent for `GET /v1/me`, which every key may read. */
  readonly scope?: ApiScope;
  /**
   * The request is on an older merchant route. A key without a profile (the marketplace's) is
   * then not stopped by the Market's API switch nor counted against a per-key limit, so onboarding
   * the public API never throttles the existing integration; a key with a profile meets every
   * check, as on `/v1`.
   */
  readonly legacyRoute?: boolean;
}

/**
 * Admits one request of the public API v1. Rule `permissions [merchant-api.api.use]` (every
 * merchant key holds it). Refuses with `api.disabled` when the Market's API is off,
 * `api.scope-missing` when the key's profile lacks the route's scope, and `api.rate-limited`
 * (with the seconds to wait) once the key passed its limit this minute. A key without a profile
 * holds every scope at the Market's default limit; a profile of another merchant (an admin's
 * mistake) holds none.
 */
export class AuthoriseApiCall extends UseCase<AuthoriseInput, ApiAccess, ApiRefusal> {
  static override readonly access: AccessDeclaration = {
    name: 'merchant-api.authorise-api-call',
    rule: { kind: 'permissions', allOf: [API_USE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantApiDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AuthoriseInput,
  ): Promise<Result<ApiAccess, ApiRefusal>> {
    const key = merchantKeyOf(context);
    if (key === null) return err(DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.profiles.find(market, key.keyId)),
      { readOnly: true },
    );
    const profile = read.ok ? read.value : undefined;
    const unmanaged = input.legacyRoute === true && profile === undefined;
    if (!settings.enabled && !unmanaged) {
      return err(refusal('api.disabled', 'The public API is switched off in this Market'));
    }
    const scopes: readonly ApiScope[] =
      profile === undefined
        ? API_SCOPES
        : profile.merchantId === key.merchantId
          ? profile.scopes
          : [];
    if (input.scope !== undefined && !holdsScope(scopes, input.scope)) {
      return err(refusal('api.scope-missing', `The key lacks the scope ${input.scope}`));
    }
    const limit = effectiveLimit(profile?.requestsPerMinute ?? null, settings);
    if (unmanaged) {
      return ok(accessOf(key, settings, scopes, limit, 0, 0));
    }
    // The subject is the Market and the key's id, hashed by the counter; never the key itself.
    const counted = await this.deps.counter.count(`${market.marketId}:${key.keyId}`);
    if (counted.count > limit) {
      logger.warn({
        msg: 'merchant-api.rate-limited',
        merchantId: key.merchantId,
        keyId: key.keyId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err(
        refusal('api.rate-limited', 'Too many requests for this key', counted.retryAfterSeconds),
      );
    }
    return ok(accessOf(key, settings, scopes, limit, counted.count, counted.retryAfterSeconds));
  }
}

function accessOf(
  key: MerchantKey,
  settings: MerchantApiSettings,
  scopes: readonly ApiScope[],
  limit: number,
  used: number,
  resetSeconds: number,
): ApiAccess {
  return {
    merchantId: key.merchantId,
    keyId: key.keyId,
    mode: settings.sandbox ? 'test' : 'live',
    scopes,
    limit,
    used,
    resetSeconds,
    defaultPageSize: settings.defaultPageSize,
    maxPageSize: settings.maxPageSize,
    webhookHosts: settings.webhookHosts,
    plugins: settings.plugins,
  };
}

export interface BeginIdempotentInput {
  /** The `Idempotency-Key` header as sent. */
  readonly key: string;
  readonly method: string;
  /** The route with its path ids (`/v1/deliveries/<id>/cancel`), never a query. */
  readonly route: string;
  readonly body: unknown;
}

export type IdempotencyStart =
  { readonly kind: 'run' } | { readonly kind: 'replay'; readonly answer: StoredAnswer };

/** How long a running record holds its key before a crashed request lets a retry in. */
const RUNNING_SECONDS = 60;

/**
 * Starts an unsafe request that carries an `Idempotency-Key`. Rule `permissions
 * [merchant-api.api.use]`. Answers `run` (the record now holds the key while the request runs),
 * or `replay` with the first answer; refuses with `idempotency.key-invalid`,
 * `idempotency.key-reused` (another request used the key) or `idempotency.in-progress`.
 */
export class BeginIdempotentRequest extends UseCase<
  BeginIdempotentInput,
  IdempotencyStart,
  ApiRefusal
> {
  static override readonly access: AccessDeclaration = {
    name: 'merchant-api.begin-idempotent-request',
    rule: { kind: 'permissions', allOf: [API_USE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantApiDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: BeginIdempotentInput,
  ): Promise<Result<IdempotencyStart, ApiRefusal>> {
    const merchant = merchantKeyOf(context);
    if (merchant === null) return Promise.resolve(err(DENIED));
    if (!isIdempotencyKey(input.key)) {
      return Promise.resolve(
        err(
          refusal(
            'idempotency.key-invalid',
            'Idempotency-Key is 1 to 255 visible ASCII characters',
          ),
        ),
      );
    }
    const fingerprint = createHash('sha256')
      .update(fingerprintInput(input.method, input.route, input.body))
      .digest('hex');
    const { market } = context;
    const { idempotency, clock } = this.deps;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<IdempotencyStart, ApiRefusal>> => {
        const now = clock.now();
        await idempotency.dropExpired(market, merchant.merchantId, input.key, now);
        const record = await idempotency.find(market, merchant.merchantId, input.key);
        const decision = decide(record, fingerprint, now);
        switch (decision.kind) {
          case 'replay':
            return ok({ kind: 'replay', answer: decision.answer });
          case 'reused':
            return err(
              refusal(
                'idempotency.key-reused',
                'This Idempotency-Key was used for another request',
              ),
            );
          case 'in-progress':
            return err(
              refusal('idempotency.in-progress', 'A request with this key is still running', 1),
            );
          case 'run': {
            const begun = await idempotency.begin(market, {
              merchantId: merchant.merchantId,
              key: input.key,
              fingerprint,
              createdAt: now,
              expiresAt: now.add({ seconds: RUNNING_SECONDS }),
            });
            return begun
              ? ok({ kind: 'run' })
              : err(
                  refusal('idempotency.in-progress', 'A request with this key is still running', 1),
                );
          }
        }
      },
    );
  }
}

export interface FinishIdempotentInput {
  readonly key: string;
  readonly answer: StoredAnswer;
}

/**
 * Ends a request begun with {@link BeginIdempotentRequest}: a replayable answer (a success, or a
 * 4xx a retry would meet again) is kept for the Market's `idempotencyHours`; any other answer
 * frees the key, so a retry runs again. Rule `permissions [merchant-api.api.use]`.
 */
export class FinishIdempotentRequest extends UseCase<FinishIdempotentInput, void, ApiRefusal> {
  static override readonly access: AccessDeclaration = {
    name: 'merchant-api.finish-idempotent-request',
    rule: { kind: 'permissions', allOf: [API_USE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantApiDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: FinishIdempotentInput,
  ): Promise<Result<void, ApiRefusal>> {
    const merchant = merchantKeyOf(context);
    if (merchant === null) return Promise.resolve(err(DENIED));
    const { market } = context;
    const { idempotency, clock, settings } = this.deps;
    const hours = settings.get(market.marketId).idempotencyHours;
    return this.deps.unitOfWork.run(market, async (): Promise<Result<void, ApiRefusal>> => {
      if (isReplayable(input.answer.status)) {
        await idempotency.complete(
          market,
          merchant.merchantId,
          input.key,
          input.answer,
          clock.now().add({ hours }),
        );
      } else {
        await idempotency.release(market, merchant.merchantId, input.key);
      }
      return ok(undefined);
    });
  }
}

/** How many expired idempotency records one run of the purge deletes. */
export const PURGE_BATCH = 500;

/**
 * Deletes the idempotency records whose keep time ended (Settings > Merchant API > idempotency
 * hours), so stored answers, which may carry recipient details, are not kept past it (Hassan
 * M1). Rule `system`: the scheduler runs it per Market.
 */
export class PurgeExpiredIdempotencyKeys extends UseCase<
  Record<string, never>,
  { readonly purged: number },
  ApiRefusal
> {
  static override readonly access: AccessDeclaration = {
    name: 'merchant-api.purge-expired-idempotency-keys',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantApiDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<{ readonly purged: number }, ApiRefusal>> {
    const { market } = context;
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<{ readonly purged: number }, ApiRefusal>> =>
        ok({ purged: await this.deps.idempotency.purgeExpired(market, now, PURGE_BATCH) }),
    );
  }
}

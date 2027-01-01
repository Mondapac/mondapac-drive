import { ok, parseId, Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import { openGate } from '../../../../../test/support/system-only-denial';
import {
  TEST_MARKETS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  testMarketId,
} from '../../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { IdempotencyRecord } from '../../domain/idempotency';
import type { KeyProfile } from '../../domain/key-profile';
import type { MerchantApiSettings } from '../../domain/settings';
import { ConfigMerchantApiSettingsProvider } from '../../infrastructure/config-merchant-api-settings.provider';
import type { MerchantApiDependencies } from '../dependencies';
import {
  AuthoriseApiCall,
  BeginIdempotentRequest,
  FinishIdempotentRequest,
} from './api-access.use-case';
import { SetKeyProfile } from './key-profiles.use-case';

const NOW = Temporal.Instant.from('2027-01-01T00:00:00Z');
const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const fileSettings = new ConfigMerchantApiSettingsProvider(registry);

const id = (n: number) => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const MERCHANT = id(0x200);
const KEY = id(0x100);

function merchantContext(market: MarketContext, merchantId = MERCHANT, sessionId = KEY) {
  return testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'merchant',
      accountId: id(0x1) as never,
      sessionId: sessionId as never,
      merchantId: merchantId as never,
    }),
    'merchant-api-0001',
  );
}

function adminContext(market: MarketContext) {
  return testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id(0xad) as never,
      sessionId: id(0xae) as never,
      merchantId: null,
    }),
    'merchant-api-admin-0001',
  );
}

function setup(override: Partial<MerchantApiSettings> = {}) {
  const profiles = new Map<string, KeyProfile>();
  const records = new Map<string, IdempotencyRecord>();
  const audited: unknown[] = [];
  let counted = 0;
  const unitOfWork = {
    run: (_market: unknown, work: () => Promise<unknown>) => work(),
  } as unknown as UnitOfWork;
  const deps: MerchantApiDependencies = {
    profiles: {
      find: (_m, keyId) => Promise.resolve(profiles.get(keyId)),
      listFor: (_m, merchantId) =>
        Promise.resolve([...profiles.values()].filter((p) => p.merchantId === merchantId)),
      save: (_m, profile) => {
        const current = profiles.get(profile.keyId);
        if (current !== undefined && current.merchantId !== profile.merchantId) {
          return Promise.resolve(false);
        }
        profiles.set(profile.keyId, profile);
        return Promise.resolve(true);
      },
    },
    idempotency: {
      find: (_m, merchantId, key) => Promise.resolve(records.get(`${merchantId}|${key}`)),
      dropExpired: (_m, merchantId, key, now) => {
        const r = records.get(`${merchantId}|${key}`);
        if (r && Temporal.Instant.compare(r.expiresAt, now) <= 0)
          records.delete(`${merchantId}|${key}`);
        return Promise.resolve();
      },
      purgeExpired: (_m, now, limit) => {
        let purged = 0;
        for (const [k, r] of records) {
          if (purged < limit && Temporal.Instant.compare(r.expiresAt, now) <= 0) {
            records.delete(k);
            purged += 1;
          }
        }
        return Promise.resolve(purged);
      },
      begin: (_m, record) => {
        const k = `${record.merchantId}|${record.key}`;
        if (records.has(k)) return Promise.resolve(false);
        records.set(k, record);
        return Promise.resolve(true);
      },
      complete: (_m, merchantId, key, answer, expiresAt) => {
        const k = `${merchantId}|${key}`;
        records.set(k, { ...records.get(k)!, answer, expiresAt });
        return Promise.resolve();
      },
      release: (_m, merchantId, key) => {
        records.delete(`${merchantId}|${key}`);
        return Promise.resolve();
      },
    },
    settings: { get: (marketId) => ({ ...fileSettings.get(marketId), ...override }) },
    counter: {
      count: () => {
        counted += 1;
        return Promise.resolve({ count: counted, retryAfterSeconds: 42 });
      },
    },
    unitOfWork,
    audit: {
      record: (_c: unknown, entry: unknown) => {
        audited.push(entry);
        return Promise.resolve();
      },
    },
    clock: { now: () => NOW },
    ids: { next: () => id(0x999) } as never,
  };
  return { deps, profiles, records, audited };
}

describe.each(TEST_MARKETS)('public API gate in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = openGate();

  it('admits a key without a profile with every scope at the Market default limit', async () => {
    const { deps } = setup();
    const result = await new AuthoriseApiCall(gate, deps).execute(merchantContext(market), {
      scope: 'deliveries:write',
    });
    const settings = fileSettings.get(testMarketId(code));
    expect(result).toMatchObject({
      ok: true,
      value: { merchantId: MERCHANT, limit: settings.defaultRequestsPerMinute, used: 1 },
    });
    expect(result.ok && result.value.mode).toBe(settings.sandbox ? 'test' : 'live');
  });

  it('refuses when the API is off, a scope is missing, or the key is over its limit', async () => {
    const off = setup({ enabled: false });
    expect(
      await new AuthoriseApiCall(gate, off.deps).execute(merchantContext(market), {}),
    ).toMatchObject({ ok: false, error: { code: 'api.disabled' } });

    const scoped = setup();
    scoped.profiles.set(KEY, {
      keyId: KEY,
      merchantId: MERCHANT,
      scopes: ['quotes:write'],
      requestsPerMinute: 1,
      updatedBy: 'admin',
      updatedAt: NOW,
    });
    const authorise = new AuthoriseApiCall(gate, scoped.deps);
    expect(
      await authorise.execute(merchantContext(market), { scope: 'deliveries:read' }),
    ).toMatchObject({ ok: false, error: { code: 'api.scope-missing' } });
    expect(
      await authorise.execute(merchantContext(market), { scope: 'quotes:write' }),
    ).toMatchObject({
      ok: true,
    });
    expect(
      await authorise.execute(merchantContext(market), { scope: 'quotes:write' }),
    ).toMatchObject({ ok: false, error: { code: 'api.rate-limited', retryAfterSeconds: 42 } });
  });

  it('leaves a key without a profile alone on the older routes: no switch, no per-key count', async () => {
    const off = setup({ enabled: false, defaultRequestsPerMinute: 1 });
    const authorise = new AuthoriseApiCall(gate, off.deps);
    for (let i = 0; i < 3; i += 1) {
      expect(
        await authorise.execute(merchantContext(market), {
          scope: 'quotes:write',
          legacyRoute: true,
        }),
      ).toMatchObject({ ok: true, value: { used: 0 } });
    }
    // On /v1 the same key meets the switch.
    expect(
      await authorise.execute(merchantContext(market), { scope: 'quotes:write' }),
    ).toMatchObject({ ok: false, error: { code: 'api.disabled' } });
    // A key with a profile meets every check on the older routes too.
    off.profiles.set(KEY, {
      keyId: KEY,
      merchantId: MERCHANT,
      scopes: ['quotes:write'],
      requestsPerMinute: null,
      updatedBy: 'admin',
      updatedAt: NOW,
    });
    expect(
      await authorise.execute(merchantContext(market), {
        scope: 'quotes:write',
        legacyRoute: true,
      }),
    ).toMatchObject({ ok: false, error: { code: 'api.disabled' } });
  });

  it("gives a profile set for another merchant's key no scope", async () => {
    const { deps, profiles } = setup();
    profiles.set(KEY, {
      keyId: KEY,
      merchantId: id(0x777),
      scopes: ['quotes:write'],
      requestsPerMinute: null,
      updatedBy: 'admin',
      updatedAt: NOW,
    });
    expect(
      await new AuthoriseApiCall(gate, deps).execute(merchantContext(market), {
        scope: 'quotes:write',
      }),
    ).toMatchObject({ ok: false, error: { code: 'api.scope-missing' } });
  });

  it('refuses every caller but a merchant key', async () => {
    const { deps } = setup();
    expect(await new AuthoriseApiCall(gate, deps).execute(adminContext(market), {})).toEqual(
      expect.objectContaining({ ok: false }),
    );
  });
});

describe.each(TEST_MARKETS)('idempotency keys in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = openGate();
  const request = { key: 'order-1-book', method: 'POST', route: '/v1/deliveries', body: { a: 1 } };

  it('runs once, replays the kept answer, and refuses another body or a running retry', async () => {
    const { deps, records } = setup();
    const begin = new BeginIdempotentRequest(gate, deps);
    const finish = new FinishIdempotentRequest(gate, deps);
    const context = merchantContext(market);

    expect(await begin.execute(context, request)).toEqual(ok({ kind: 'run' }));
    expect(await begin.execute(context, request)).toMatchObject({
      ok: false,
      error: { code: 'idempotency.in-progress' },
    });
    await finish.execute(context, {
      key: request.key,
      answer: { status: 201, body: { id: 'd1' } },
    });
    expect(await begin.execute(context, request)).toEqual(
      ok({ kind: 'replay', answer: { status: 201, body: { id: 'd1' } } }),
    );
    expect(await begin.execute(context, { ...request, body: { a: 2 } })).toMatchObject({
      ok: false,
      error: { code: 'idempotency.key-reused' },
    });
    const hours = fileSettings.get(testMarketId(code)).idempotencyHours;
    expect(records.get(`${MERCHANT}|${request.key}`)!.expiresAt).toEqual(NOW.add({ hours }));
  });

  it('frees the key after a 5xx, so a retry runs again', async () => {
    const { deps } = setup();
    const context = merchantContext(market);
    const begin = new BeginIdempotentRequest(gate, deps);
    await begin.execute(context, request);
    await new FinishIdempotentRequest(gate, deps).execute(context, {
      key: request.key,
      answer: { status: 503, body: null },
    });
    expect(await begin.execute(context, request)).toEqual(ok({ kind: 'run' }));
  });

  it("keeps one merchant's keys apart from another's", async () => {
    const { deps } = setup();
    const begin = new BeginIdempotentRequest(gate, deps);
    await begin.execute(merchantContext(market), request);
    expect(
      await begin.execute(merchantContext(market, id(0x201) as never, id(0x101) as never), request),
    ).toEqual(ok({ kind: 'run' }));
  });

  it('refuses a malformed key', async () => {
    const { deps } = setup();
    expect(
      await new BeginIdempotentRequest(gate, deps).execute(merchantContext(market), {
        ...request,
        key: 'has space',
      }),
    ).toMatchObject({ ok: false, error: { code: 'idempotency.key-invalid' } });
  });
});

describe.each(TEST_MARKETS)('key profiles in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = openGate();

  it('sets scopes and a limit, audited, and refuses a limit over the Market highest', async () => {
    const { deps, profiles, audited } = setup();
    const set = new SetKeyProfile(gate, deps);
    const max = fileSettings.get(testMarketId(code)).maxRequestsPerMinute;
    expect(
      await set.execute(adminContext(market), {
        merchantId: MERCHANT,
        keyId: KEY,
        scopes: ['deliveries:read', 'quotes:write'],
        requestsPerMinute: max + 1,
      }),
    ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const saved = await set.execute(adminContext(market), {
      merchantId: MERCHANT,
      keyId: KEY,
      scopes: ['deliveries:read', 'quotes:write'],
      requestsPerMinute: null,
    });
    expect(saved).toMatchObject({
      ok: true,
      value: { scopes: ['quotes:write', 'deliveries:read'] },
    });
    expect(profiles.get(KEY)?.requestsPerMinute).toBeNull();
    expect(audited).toHaveLength(1);
  });

  it('refuses a merchant key', async () => {
    const { deps } = setup();
    expect(
      await new SetKeyProfile(gate, deps).execute(merchantContext(market), {
        merchantId: MERCHANT,
        keyId: KEY,
        scopes: ['quotes:write'],
        requestsPerMinute: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
  });
});

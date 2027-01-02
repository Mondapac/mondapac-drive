import { parseId, Temporal, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import {
  directUnitOfWork,
  FakeDeliveryReads,
  InMemoryIntegrityStore,
  plainKeys,
} from '../../../../../test/support/integrity-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import type { AccessDecision, AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { AuditEntry } from '@mondapac-drive/shared-kernel';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { IntegritySettings, SignalKind, SignalMode } from '../../domain/signals';
import type { IntegrityDependencies } from '../dependencies';
import { MyIntegrity, ReportDevice } from './device.use-case';
import { PurgeIntegrityData } from './purge.use-case';
import { RecordDelivered, RecordDispatch, RecordFailed } from './record-signals.use-case';
import { CourierPhotoProof } from '../photo-proof';
import { DecideCase, DecideSuspension, GetCase, ListCases, ShadowSignals } from './review.use-case';

// Integrity's use cases (handoff 99) over an in-memory store, for both Market fixtures: what
// each switch does, one open case per courier, a person's decision, and photo proof.

const START = Temporal.Instant.from('2027-01-02T03:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const allow: AuthorisationCheck = {
  check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
};
const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>('01990000-0000-7000-8000-0000000000a1');
const COURIER = id<'Account'>('01990000-0000-7000-8000-0000000000b1');
const OTHER_COURIER = id<'Account'>('01990000-0000-7000-8000-0000000000b2');
const SESSION = id<'Session'>('01990000-0000-7000-8000-00000000a001');
const INSTALL = '6a1f8c2e-4b7d-4e2a-9c11-2f3d4e5a6b7c';
const DELIVERY = '01990000-0000-7000-8000-0000000000d1';

let eventCount = 0;
const event = (subscriber: string): EventDelivery => ({
  eventId: id<'event'>(`01990000-0000-7000-8000-${String(++eventCount).padStart(12, '0')}`),
  subscriber,
  attempt: 1,
});

describe.each(TEST_MARKETS)('integrity use cases in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const gate = createUseCaseGate(markets, allow);
  const system = testCallContext(market, 'system');
  const as = (population: 'admin' | 'courier', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: SESSION,
        merchantId: null,
      }),
    );
  const admin = as('admin', ADMIN);
  const courier = as('courier', COURIER);

  let store: InMemoryIntegrityStore;
  let reads: FakeDeliveryReads;
  let clock: FixedClock;
  let audits: AuditEntry[];
  let modes: Partial<Record<SignalKind, SignalMode>>;
  let deps: IntegrityDependencies;

  beforeEach(() => {
    store = new InMemoryIntegrityStore();
    reads = new FakeDeliveryReads();
    clock = new FixedClock(START);
    audits = [];
    modes = {};
    const settings = {
      get: (marketId: MarketId): IntegritySettings => {
        const base = markets.get(marketId).integrity;
        const signals = { ...base.signals };
        for (const [kind, mode] of Object.entries(modes)) {
          signals[kind as SignalKind] = { ...signals[kind as SignalKind], mode };
        }
        return { ...base, signals };
      },
    };
    deps = {
      store,
      keys: plainKeys,
      dropoffs: reads,
      trails: reads,
      settings,
      unitOfWork: directUnitOfWork(),
      audit: {
        record: (_context, entry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      clock,
      ids: new SequenceIdGenerator(clock),
    };
  });

  const settings = () => deps.settings.get(market.marketId);
  const report = (context = courier, mockReadings = 0, tampered = false, installId = INSTALL) =>
    new ReportDevice(gate, deps).execute(context, { installId, mockReadings, tampered });

  it('records nothing for a switched-off signal', async () => {
    modes = { 'mock-location': 'off' };
    await expect(report(courier, settings().mockMinReadings)).resolves.toEqual({
      ok: true,
      value: { photoProofRequired: false },
    });
    expect(store.signals).toHaveLength(0);
  });

  it('records a shadow signal outside any case, and opens nothing', async () => {
    modes = { 'mock-location': 'shadow' };
    await report(courier, settings().mockMinReadings);
    expect(store.signals).toMatchObject([{ kind: 'mock-location', mode: 'shadow', caseId: null }]);
    expect(store.cases.size).toBe(0);
    const tuning = await new ShadowSignals(gate, deps).execute(admin, { days: 7 });
    expect(tuning.ok && tuning.value.counts).toEqual([
      { kind: 'mock-location', mode: 'shadow', count: 1 },
    ]);
  });

  it('opens one case per courier for live signals and raises a repeat once', async () => {
    modes = { 'mock-location': 'on', 'device-tampered': 'on' };
    await report(courier, settings().mockMinReadings, true);
    await report(courier, settings().mockMinReadings, true);
    expect(store.signals).toHaveLength(2);
    expect(store.cases.size).toBe(1);
    const [found] = [...store.cases.values()];
    expect(found).toMatchObject({
      courierId: COURIER,
      status: 'open',
      signalCount: 2,
      score:
        settings().signals['mock-location'].score + settings().signals['device-tampered'].score,
    });
    // After the repeat window the same finding counts again.
    clock.advance(Temporal.Duration.from({ hours: settings().repeatHours + 1 }));
    await report(courier, settings().mockMinReadings);
    expect(store.signals).toHaveLength(3);
    expect(store.cases.size).toBe(1);
  });

  it('finds an install shared by two couriers, never storing the install id', async () => {
    modes = { 'shared-device': 'on' };
    await report(courier);
    await report(as('courier', OTHER_COURIER));
    expect(store.signals).toMatchObject([{ kind: 'shared-device', courierId: OTHER_COURIER }]);
    expect(store.observations.every((row) => row.key !== INSTALL)).toBe(true);
  });

  it('finds a courier on more installs than the Market allows', async () => {
    modes = { 'account-sharing': 'on' };
    for (let n = 0; n <= settings().maxDevicesPerCourier; n += 1) {
      await report(
        courier,
        0,
        false,
        `6a1f8c2e-4b7d-4e2a-9c11-2f3d4e5a6b${String(n).padStart(2, '0')}`,
      );
    }
    expect(store.signals.map((row) => row.kind)).toEqual(['account-sharing']);
  });

  it('refuses a malformed install id and an admin reporting a device', async () => {
    await expect(report(courier, 0, false, 'not-a-uuid')).resolves.toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    await expect(report(admin)).resolves.toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
  });

  it('checks a delivered delivery against its trail and drop-off', async () => {
    modes = { 'far-drop-off': 'on', 'no-stop': 'on', 'impossible-speed': 'off' };
    const dropoff = { lat: -27.4698, lng: 153.0251 };
    reads.dropoffs.set(DELIVERY, { point: dropoff, postcode: '4000' });
    const farAway = { lat: dropoff.lat + 0.05, lng: dropoff.lng };
    reads.trails.set(DELIVERY, [
      { point: farAway, accuracyMetres: 5, at: START.subtract({ seconds: 60 }) },
      { point: farAway, accuracyMetres: 5, at: START.subtract({ seconds: 5 }) },
    ]);
    const done = await new RecordDelivered(gate, deps).execute(system, {
      delivery: event('integrity.check-delivered'),
      deliveryId: DELIVERY,
      courierId: COURIER,
      deliveredAt: START,
    });
    expect(done).toEqual({ ok: true, value: 2 });
    expect(store.signals.map((row) => row.kind).sort()).toEqual(['far-drop-off', 'no-stop']);
    expect(JSON.stringify(store.signals)).not.toContain(String(farAway.lat));
    // The same event again changes nothing (the inbox).
    await expect(
      new RecordDelivered(gate, deps).execute(admin, {
        delivery: event('integrity.check-delivered'),
        deliveryId: DELIVERY,
        courierId: COURIER,
        deliveredAt: START,
      }),
    ).resolves.toMatchObject({ ok: false });
  });

  it('counts failed deliveries at one address across couriers', async () => {
    modes = { 'repeated-not-delivered': 'on' };
    const failures = settings().notDeliveredMinCount;
    for (let n = 0; n < failures; n += 1) {
      const deliveryId = `01990000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
      reads.dropoffs.set(deliveryId, { point: { lat: -27.47, lng: 153.02 }, postcode: '4000' });
      await new RecordFailed(gate, deps).execute(system, {
        delivery: event('integrity.check-failed'),
        deliveryId,
        courierId: n % 2 === 0 ? COURIER : OTHER_COURIER,
      });
    }
    expect(store.signals).toHaveLength(1);
    expect(store.signals[0]?.evidence).toMatchObject({ failures, couriers: 2 });
  });

  it('raises boost abuse only for jobs declined and then taken with a boost', async () => {
    modes = { 'boost-abuse': 'on' };
    const record = new RecordDispatch(gate, deps);
    const step = (deliveryId: string, change: Parameters<RecordDispatch['execute']>[1]['change']) =>
      record.execute(system, {
        delivery: event('integrity.check-assigned'),
        deliveryId,
        courierId: COURIER,
        change,
      });
    // Taking a boosted job never declined, and a decline alone, are no signal.
    await step('01990000-0000-7000-8000-000000000200', { kind: 'assigned', boosted: true });
    await step('01990000-0000-7000-8000-000000000201', { kind: 'declined' });
    expect(store.signals).toHaveLength(0);
    for (let n = 0; n < settings().boostMinCount; n += 1) {
      const deliveryId = `01990000-0000-7000-8000-0000000003${String(n).padStart(2, '0')}`;
      await step(deliveryId, { kind: 'declined' });
      await step(deliveryId, { kind: 'assigned', boosted: true });
    }
    expect(store.signals.map((row) => row.kind)).toEqual(['boost-abuse']);
  });

  describe('review', () => {
    const openOne = async () => {
      modes = { 'mock-location': 'on' };
      // Past the repeat window, so the same finding is a new signal.
      clock.advance(Temporal.Duration.from({ hours: settings().repeatHours + 1 }));
      await report(courier, settings().mockMinReadings);
      return [...store.cases.values()].find((found) => found.status === 'open')!.id;
    };

    it('lists open cases and shows one with its evidence, audited', async () => {
      const caseId = await openOne();
      const list = await new ListCases(gate, deps).execute(admin, { status: 'open' });
      expect(list.ok && list.value.map((row) => row.found.id)).toEqual([caseId]);
      const detail = await new GetCase(gate, deps).execute(admin, { caseId });
      expect(detail.ok && detail.value.signals).toHaveLength(1);
      expect(audits.map((entry) => entry.action)).toEqual(['integrity.case.viewed']);
    });

    it('a person requires photo proof; the courier and delivery see it', async () => {
      const caseId = await openOne();
      const decided = await new DecideCase(gate, deps).execute(admin, {
        caseId,
        decision: 'require-photo',
        reason: 'Mock locations on three days',
      });
      expect(decided).toMatchObject({ ok: true, value: { found: { status: 'decided' } } });
      expect(audits.map((entry) => entry.action)).toEqual(['integrity.case.decided']);
      await expect(new MyIntegrity(gate, deps).execute(courier, {})).resolves.toEqual({
        ok: true,
        value: { photoProofRequired: true },
      });
      clock.advance(Temporal.Duration.from({ hours: 24 * settings().photoProofDays + 1 }));
      await expect(new MyIntegrity(gate, deps).execute(courier, {})).resolves.toEqual({
        ok: true,
        value: { photoProofRequired: false },
      });
    });

    it('refuses a second decision, an unknown case, no reason and a courier deciding', async () => {
      const caseId = await openOne();
      const decide = new DecideCase(gate, deps);
      await decide.execute(admin, { caseId, decision: 'dismiss', reason: 'GPS glitch, checked' });
      await expect(
        decide.execute(admin, { caseId, decision: 'warn', reason: 'second thoughts' }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'integrity.case-state' } });
      await expect(
        decide.execute(admin, {
          caseId: '01990000-0000-7000-8000-00000000ffff',
          decision: 'warn',
          reason: 'nobody',
        }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'integrity.case-not-found' } });
      const next = await openOne();
      expect(next).not.toBe(caseId);
      await expect(
        decide.execute(admin, { caseId: next, decision: 'warn', reason: '' }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      await expect(
        decide.execute(courier, { caseId: next, decision: 'dismiss', reason: 'not me, honest' }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'access.denied' } });
    });

    it("records suspend only through the use case that also needs fleet's key", async () => {
      const caseId = await openOne();
      expect(DecideSuspension.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['integrity.case.decide', 'fleet.courier.decide'],
      });
      await expect(
        new DecideCase(gate, deps).execute(admin, {
          caseId,
          decision: 'suspend',
          reason: 'Mock locations again',
        }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      await expect(
        new DecideSuspension(gate, deps).execute(admin, {
          caseId,
          decision: 'warn',
          reason: 'Mock locations again',
        }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      await expect(
        new DecideSuspension(gate, deps).execute(admin, {
          caseId,
          decision: 'suspend',
          reason: 'Mock locations again',
        }),
      ).resolves.toMatchObject({ ok: true, value: { found: { decision: 'suspend' } } });
    });

    it('answers delivery from the store, not a courier key, and only for a courier', async () => {
      const caseId = await openOne();
      const proof = new CourierPhotoProof(store, deps.unitOfWork, clock);
      await expect(proof.required(courier)).resolves.toBe(false);
      await new DecideCase(gate, deps).execute(admin, {
        caseId,
        decision: 'require-photo',
        reason: 'Mock locations on three days',
      });
      await expect(proof.required(courier)).resolves.toBe(true);
      await expect(proof.required(admin)).resolves.toBe(false);
    });

    it('keeps a decided case while its photo proof runs past the purge cutoff', async () => {
      const caseId = await openOne();
      await new DecideCase(gate, deps).execute(admin, {
        caseId,
        decision: 'require-photo',
        reason: 'Mock locations on three days',
      });
      const kept = store.cases.get(caseId);
      expect(kept).toBeDefined();
      if (kept === undefined) return;
      const far = clock.now().add(Temporal.Duration.from({ hours: 24 * 1000 }));
      store.cases.set(caseId, { ...kept, photoProofUntil: far });
      clock.advance(Temporal.Duration.from({ hours: 24 * settings().retentionDays + 1 }));
      await new PurgeIntegrityData(gate, deps).execute(system, {});
      expect(store.cases.has(caseId as never)).toBe(true);
    });

    it('purges decided cases and old data, keeping open cases', async () => {
      const decidedId = await openOne();
      await new DecideCase(gate, deps).execute(admin, {
        caseId: decidedId,
        decision: 'dismiss',
        reason: 'Checked with the courier',
      });
      const openId = await openOne();
      clock.advance(Temporal.Duration.from({ hours: 24 * settings().retentionDays + 1 }));
      const purged = await new PurgeIntegrityData(gate, deps).execute(system, {});
      expect(purged).toMatchObject({ ok: true, value: { cases: 1 } });
      expect([...store.cases.keys()]).toEqual([openId]);
      expect(store.signals.every((row) => row.caseId === openId)).toBe(true);
    });
  });
});

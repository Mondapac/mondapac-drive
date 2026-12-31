import { parseId, Temporal } from '@mondapac-drive/shared-kernel';
import type { CallContext, MarketId } from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/in-memory-audit-chain';
import { InMemorySafetyStore } from '../../../../../test/support/safety-fakes';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { SafetySettings } from '../../domain/settings';
import { ConfigSafetySettingsProvider } from '../../infrastructure/config-safety-settings.provider';
import type { SafetyDependencies } from '../dependencies';
import type { CourierDelivery } from '../ports';
import { CreateSafetyZone, ResolveSafetyAlert, ViewSafetyAlert } from './admin-safety.use-case';
import { RaiseEmergency, ReportSafetyIssue, SendSafetyHeartbeat } from './courier-safety.use-case';
import { ReadDispatchSafety, ReadNightDropText, SweepSafety } from './system-safety.use-case';

const id = (n: number) => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const COURIER = id(0xc1);
const OTHER = id(0xc2);
const ADMIN = id(0xa1);
const DELIVERY = id(0xd1);
const PICKUP = { lat: -27.47, lng: 153.02 };
const DROPOFF = { lat: -27.5, lng: 153.05 };
// About 3 km from both stops.
const ROADSIDE = { lat: -27.5, lng: 153.0 };
// 02:00 UTC is midday in Brisbane; the night tests below set the zone to UTC.
const START = Temporal.Instant.from('2026-12-31T02:00:00Z');

type Tweak = (settings: SafetySettings) => SafetySettings;

describe.each(TEST_MARKET_IDS)('courier safety in market %s (package 91)', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const person = (population: 'courier' | 'admin', accountId: ReturnType<typeof id>, n: number) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: accountId as never,
        sessionId: id(0x100 + n) as never,
        merchantId: null,
      }),
      `safety-${population}-000${n}`,
    );
  const courier = person('courier', COURIER, 1);
  const other = person('courier', OTHER, 2);
  const admin = person('admin', ADMIN, 3);

  const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const config = new ConfigSafetySettingsProvider(registry);

  function setUp(tweak: Tweak = (s) => s) {
    const store = new InMemorySafetyStore();
    const clock = new FixedClock(START);
    const audit: { action: string }[] = [];
    const mails: string[] = [];
    let mailDown = false;
    const delivery: CourierDelivery = {
      status: 'PICKED_UP',
      serviceAreaCode: 'AREA-1',
      pickup: { address: '1 Pick St', suburb: 'Pickton', postcode: '4000', point: PICKUP },
      dropoff: { address: '2 Drop St', suburb: 'Dropton', postcode: '4001', point: DROPOFF },
    };
    const deps: SafetyDependencies = {
      store,
      deliveries: {
        ownDelivery: (context: CallContext, deliveryId: string) =>
          Promise.resolve(context === courier && deliveryId === DELIVERY ? delivery : undefined),
      },
      settings: { get: (marketId: MarketId) => tweak(config.get(marketId)) },
      notifier: {
        notify: (_m, _s, alert) => {
          if (mailDown) return Promise.reject(new Error('mail down'));
          mails.push(alert.id);
          return Promise.resolve();
        },
      },
      areas: () => ['AREA-1', 'AREA-2'],
      unitOfWork: new FakeUnitOfWork(),
      audit: {
        record: (_context, entry) => {
          audit.push({ action: (entry as unknown as { action: string }).action });
          return Promise.resolve();
        },
      },
      clock,
      ids: new SequenceIdGenerator(clock),
    };
    const gate = openGate();
    return {
      store,
      clock,
      audit,
      mails,
      setMailDown: (down: boolean) => {
        mailDown = down;
      },
      emergency: new RaiseEmergency(gate, deps),
      heartbeat: new SendSafetyHeartbeat(gate, deps),
      report: new ReportSafetyIssue(gate, deps),
      resolve: new ResolveSafetyAlert(gate, deps),
      view: new ViewSafetyAlert(gate, deps),
      createZone: new CreateSafetyZone(gate, deps),
      sweep: new SweepSafety(gate, deps),
      dispatch: new ReadDispatchSafety(gate, deps),
      nightText: new ReadNightDropText(gate, deps),
    };
  }

  const withOnCall: Tweak = (s) => ({
    ...s,
    emergency: { ...s.emergency, onCallEmails: ['oncall@example.test'] },
  });

  it('reads the market file: the emergency number and safe defaults (shadow where it acts on people)', () => {
    const settings = config.get(market.marketId);
    expect(settings.emergency.dialNumber).toBe(code === 'AU' ? '000' : '999');
    expect(settings.checkIn.state).toBe('shadow');
    expect(settings.longStop.state).toBe('shadow');
  });

  describe('the emergency button', () => {
    it('opens one alert with the position, audits it and mails on-call at once', async () => {
      const t = setUp(withOnCall);
      const first = await t.emergency.execute(courier, { ...ROADSIDE, deliveryId: DELIVERY });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.value).toMatchObject({
        kind: 'emergency',
        status: 'open',
        deliveryId: DELIVERY,
      });
      expect(first.value.lastPoint).toMatchObject(ROADSIDE);
      expect(t.audit).toEqual([{ action: 'safety.emergency.raised' }]);
      expect(t.mails).toEqual([first.value.id]);
      expect(t.store.alerts.get(first.value.id)?.notifiedAt).not.toBeNull();

      // A second press answers the same alert with the newer position, no second mail.
      t.clock.advance(Temporal.Duration.from({ seconds: 30 }));
      const again = await t.emergency.execute(courier, { lat: -27.51, lng: 153.0 });
      expect(again.ok && again.value.id).toBe(first.value.id);
      expect(t.store.alerts.size).toBe(1);
      expect(t.mails).toHaveLength(1);
    });

    it('is recorded even with the button turned off, and the sweep retries a failed mail', async () => {
      const t = setUp((s) => withOnCall({ ...s, emergency: { ...s.emergency, enabled: false } }));
      t.setMailDown(true);
      const raised = await t.emergency.execute(courier, {});
      expect(raised.ok).toBe(true);
      expect(t.mails).toHaveLength(0);

      t.setMailDown(false);
      const swept = await t.sweep.execute(system, {});
      expect(swept.ok && swept.value.notified).toBe(1);
      expect(t.mails).toHaveLength(1);
    });

    it('drops the shared position when ops resolve the alert', async () => {
      const t = setUp();
      const raised = await t.emergency.execute(courier, ROADSIDE);
      if (!raised.ok) throw new Error('not raised');
      const closed = await t.resolve.execute(admin, {
        alertId: raised.value.id,
        note: 'Called, all fine',
      });
      expect(closed.ok && closed.value).toMatchObject({ status: 'resolved', lastPoint: null });
      expect(t.audit.map((entry) => entry.action)).toContain('safety.alert.resolved');
    });

    it('audits who opened the position and contact, and shows no position once closed', async () => {
      const t = setUp();
      const raised = await t.emergency.execute(courier, ROADSIDE);
      if (!raised.ok) throw new Error('not raised');
      const open = await t.view.execute(admin, { alertId: raised.value.id });
      expect(open.ok && open.value.alert.lastPoint).toMatchObject(ROADSIDE);
      expect(t.audit.map((entry) => entry.action)).toContain('safety.alert.viewed');

      // A closed alert that still holds a position (older rows) never shows it, and the sweep
      // drops it after the retention.
      t.store.alerts.set(raised.value.id, { ...raised.value, status: 'cancelled' });
      const closed = await t.view.execute(admin, { alertId: raised.value.id });
      expect(closed.ok && closed.value.alert.lastPoint).toBeNull();
      t.clock.advance(
        Temporal.Duration.from({ hours: config.get(market.marketId).positionRetentionHours + 1 }),
      );
      await t.sweep.execute(system, {});
      expect(t.store.alerts.get(raised.value.id)?.lastPoint).toBeNull();
    });

    it('refuses a caller who is not a courier', async () => {
      const t = setUp();
      const result = await t.emergency.execute(admin, ROADSIDE);
      expect(result.ok).toBe(false);
    });
  });

  describe('positions', () => {
    it('are not kept off a job without an open alert', async () => {
      const t = setUp();
      expect((await t.heartbeat.execute(courier, ROADSIDE)).ok).toBe(true);
      expect(t.store.positions.size).toBe(0);
    });

    it("are kept on the courier's own job only, and purged after the retention", async () => {
      const t = setUp();
      await t.heartbeat.execute(other, { ...ROADSIDE, deliveryId: DELIVERY });
      expect(t.store.positions.size).toBe(0);
      await t.heartbeat.execute(courier, { ...ROADSIDE, deliveryId: DELIVERY });
      expect(t.store.positions.get(COURIER)?.deliveryId).toBe(DELIVERY);

      t.clock.advance(
        Temporal.Duration.from({ hours: config.get(market.marketId).positionRetentionHours + 1 }),
      );
      const swept = await t.sweep.execute(system, {});
      expect(swept.ok && swept.value.purged).toBe(1);
      expect(t.store.positions.size).toBe(0);
    });
  });

  describe('long stops', () => {
    async function standStill(t: ReturnType<typeof setUp>, minutes: number) {
      await t.heartbeat.execute(courier, { ...ROADSIDE, deliveryId: DELIVERY });
      for (let minute = 0; minute < minutes; minute += 1) {
        t.clock.advance(Temporal.Duration.from({ minutes: 1 }));
        await t.heartbeat.execute(courier, { ...ROADSIDE, deliveryId: DELIVERY });
      }
    }

    it('in shadow are recorded closed, without the position, and nobody is asked or told', async () => {
      const t = setUp(withOnCall);
      await standStill(t, config.get(market.marketId).longStop.stillMinutes);
      const swept = await t.sweep.execute(system, {});
      expect(swept.ok && swept.value.longStops).toBe(1);
      const [alert] = [...t.store.alerts.values()];
      expect(alert).toMatchObject({
        kind: 'long-stop',
        shadow: true,
        status: 'cancelled',
        lastPoint: null,
      });
      expect(t.mails).toHaveLength(0);

      // Once per stop.
      t.clock.advance(Temporal.Duration.from({ minutes: 1 }));
      await t.heartbeat.execute(courier, { ...ROADSIDE, deliveryId: DELIVERY });
      const again = await t.sweep.execute(system, {});
      expect(again.ok && again.value.longStops).toBe(0);
    });

    it('when on ask the courier first, then open to ops if nobody answers', async () => {
      const t = setUp((s) => withOnCall({ ...s, longStop: { ...s.longStop, state: 'on' } }));
      await standStill(t, config.get(market.marketId).longStop.stillMinutes);
      await t.sweep.execute(system, {});
      const [checking] = [...t.store.alerts.values()];
      expect(checking).toMatchObject({ kind: 'long-stop', shadow: false, status: 'checking' });

      t.clock.advance(
        Temporal.Duration.from({ minutes: config.get(market.marketId).longStop.answerMinutes }),
      );
      const swept = await t.sweep.execute(system, {});
      expect(swept.ok && swept.value.opened).toBe(1);
      expect(t.store.alerts.get(checking!.id)?.status).toBe('open');
    });

    it('are off when the setting is off', async () => {
      const t = setUp((s) => ({ ...s, longStop: { ...s.longStop, state: 'off' } }));
      await standStill(t, 30);
      const swept = await t.sweep.execute(system, {});
      expect(swept.ok && swept.value.longStops).toBe(0);
      expect(t.store.alerts.size).toBe(0);
    });
  });

  describe('what dispatch reads', () => {
    it('lists a courier who asked not to go back to a stop as an avoider (no penalty, just order)', async () => {
      const t = setUp();
      const reported = await t.report.execute(courier, {
        deliveryId: DELIVERY,
        stop: 'dropoff',
        kind: 'aggressive-person',
        avoid: true,
      });
      expect(reported.ok).toBe(true);
      const read = await t.dispatch.execute(system, {
        serviceAreaCode: 'AREA-1',
        points: [DROPOFF],
      });
      expect(read.ok && read.value).toEqual({
        held: false,
        avoiders: [COURIER],
        avoidMode: 'last',
      });

      const elsewhere = await t.dispatch.execute(system, {
        serviceAreaCode: 'AREA-1',
        points: [ROADSIDE],
      });
      expect(elsewhere.ok && elsewhere.value.avoiders).toEqual([]);
    });

    it('holds jobs in an unsafe zone until it ends, and only area-wide zones hold the whole area', async () => {
      const t = setUp();
      const zone = await t.createZone.execute(admin, {
        center: ROADSIDE,
        radiusMetres: 500,
        reason: 'Flooding',
        until: START.add({ hours: 6 }).toString(),
      });
      expect(zone.ok).toBe(true);
      expect(t.audit.map((entry) => entry.action)).toEqual(['safety.zone.created']);
      const inside = await t.dispatch.execute(system, {
        serviceAreaCode: 'AREA-1',
        points: [ROADSIDE],
      });
      expect(inside.ok && inside.value.held).toBe(true);
      const outside = await t.dispatch.execute(system, {
        serviceAreaCode: 'AREA-1',
        points: [DROPOFF],
      });
      expect(outside.ok && outside.value.held).toBe(false);

      t.clock.advance(Temporal.Duration.from({ hours: 7 }));
      const later = await t.dispatch.execute(system, {
        serviceAreaCode: 'AREA-1',
        points: [ROADSIDE],
      });
      expect(later.ok && later.value.held).toBe(false);
    });

    it('refuses a zone longer than the settings allow', async () => {
      const t = setUp();
      const zone = await t.createZone.execute(admin, {
        serviceAreaCode: 'AREA-2',
        reason: 'Storm',
        until: START.add({ hours: config.get(market.marketId).zones.maxHours + 1 }).toString(),
      });
      expect(zone.ok).toBe(false);
    });
  });

  describe('the outside-light reminder', () => {
    const night = Temporal.Instant.from('2026-12-31T22:00:00Z');
    const zoned = (s: SafetySettings): SafetySettings => ({ ...s, timeZone: 'UTC' });

    it("is the settings' text at night and nothing by day", async () => {
      const t = setUp(zoned);
      const atNight = await t.nightText.execute(system, { at: night });
      expect(atNight.ok && atNight.value).toBe(config.get(market.marketId).nightDrop.text);
      const byDay = await t.nightText.execute(system, {
        at: Temporal.Instant.from('2026-12-31T12:00:00Z'),
      });
      expect(byDay.ok && byDay.value).toBeNull();
    });

    it('is nothing when turned off', async () => {
      const t = setUp((s) => zoned({ ...s, nightDrop: { ...s.nightDrop, enabled: false } }));
      const result = await t.nightText.execute(system, { at: night });
      expect(result.ok && result.value).toBeNull();
    });
  });

  it('keeps the sweep and the in-process reads for the system actor only', async () => {
    const t = setUp();
    const marketCode = code as 'AU' | 'ZZ';
    await expectSystemOnly(marketCode, (context) => t.sweep.execute(context, {}));
    await expectSystemOnly(marketCode, (context) =>
      t.dispatch.execute(context, { serviceAreaCode: 'AREA-1', points: [] }),
    );
    await expectSystemOnly(marketCode, (context) => t.nightText.execute(context, { at: START }));
  });
});

import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
  testMarketId,
} from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { addSignal, decide, openCase, photoProofActive, reasonOf } from './case';
import { IntegrityDomainError } from './errors';
import {
  accountSharing,
  boostAbuse,
  deviceTampered,
  farDropOff,
  impossibleSpeed,
  metresBetween,
  mockLocation,
  noStop,
  repeatedNotDelivered,
  sharedDevice,
  SIGNAL_KINDS,
  type IntegritySettings,
  type LatLng,
  type TrailPoint,
} from './signals';

// Integrity's detectors and its case (handoff 99), on the AU file and the synthetic ZZ market:
// every threshold comes from the Market's settings, so each check is made just inside and just
// outside the Market's own value.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-02T03:00:00Z');
const DROPOFF: LatLng = { lat: -27.4698, lng: 153.0251 };
/** Metres per degree of latitude, near enough for building test points. */
const M_PER_DEG = 111_195;
const north = (from: LatLng, metres: number): LatLng => ({
  lat: from.lat + metres / M_PER_DEG,
  lng: from.lng,
});
const at = (seconds: number) => T0.add({ seconds });
const point = (where: LatLng, seconds: number, accuracyMetres = 0): TrailPoint => ({
  point: where,
  accuracyMetres,
  at: at(seconds),
});

describe.each(TEST_MARKETS)('integrity detectors in market %s', (code) => {
  const settings: IntegritySettings = markets.get(testMarketId(code)).integrity;

  it('states every signal, starting in shadow or off, never on', () => {
    expect(Object.keys(settings.signals).sort()).toEqual([...SIGNAL_KINDS].sort());
    for (const kind of SIGNAL_KINDS) {
      expect(settings.signals[kind].mode).not.toBe('on');
    }
  });

  it('measures distance on the globe', () => {
    expect(Math.round(metresBetween(DROPOFF, north(DROPOFF, 1000)))).toBeGreaterThan(995);
    expect(Math.round(metresBetween(DROPOFF, north(DROPOFF, 1000)))).toBeLessThan(1005);
  });

  describe('impossible speed', () => {
    const gap = settings.speedMinSeconds * 10;
    const metresAt = (kmh: number) => (kmh / 3.6) * gap;

    it('raises a jump above the limit, with numbers only', () => {
      const trail = [
        point(DROPOFF, 0),
        point(north(DROPOFF, metresAt(settings.maxSpeedKmh * 2)), gap),
      ];
      const found = impossibleSpeed(settings, trail, 'd1');
      expect(found).toMatchObject({ kind: 'impossible-speed', subject: 'd1', deliveryId: 'd1' });
      expect(found?.evidence.limitKmh).toBe(settings.maxSpeedKmh);
      expect(found?.evidence.kmh).toBeGreaterThan(settings.maxSpeedKmh);
    });

    it('keeps a fast but possible courier, and takes accuracy off the jump', () => {
      const fast = [
        point(DROPOFF, 0),
        point(north(DROPOFF, metresAt(settings.maxSpeedKmh * 0.9)), gap),
      ];
      expect(impossibleSpeed(settings, fast, 'd1')).toBeUndefined();
      const fuzzy = [
        point(DROPOFF, 0, metresAt(settings.maxSpeedKmh)),
        point(
          north(DROPOFF, metresAt(settings.maxSpeedKmh * 1.5)),
          gap,
          metresAt(settings.maxSpeedKmh),
        ),
      ];
      expect(impossibleSpeed(settings, fuzzy, 'd1')).toBeUndefined();
    });

    it('ignores points closer in time than the trusted gap (GPS jitter)', () => {
      const jitter = [point(DROPOFF, 0), point(north(DROPOFF, 5000), settings.speedMinSeconds - 1)];
      expect(impossibleSpeed(settings, jitter, 'd1')).toBeUndefined();
    });
  });

  describe('far drop-off', () => {
    const delivered = at(600);

    it('raises "delivered" tapped beyond the limit', () => {
      const trail = [point(north(DROPOFF, settings.dropOffMaxMetres * 3), 590)];
      const found = farDropOff(settings, trail, DROPOFF, delivered, 'd1');
      expect(found?.kind).toBe('far-drop-off');
      expect(found?.evidence.limitMetres).toBe(settings.dropOffMaxMetres);
    });

    it('keeps a tap within the limit plus the fix accuracy, and an unknown position', () => {
      expect(
        farDropOff(
          settings,
          [point(north(DROPOFF, settings.dropOffMaxMetres - 5), 590)],
          DROPOFF,
          delivered,
          'd1',
        ),
      ).toBeUndefined();
      expect(
        farDropOff(
          settings,
          [point(north(DROPOFF, settings.dropOffMaxMetres + 40), 590, 50)],
          DROPOFF,
          delivered,
          'd1',
        ),
      ).toBeUndefined();
      // Only points before the look-back: nothing is known.
      const old = 600 - settings.lookbackMinutes * 60 - 10;
      expect(
        farDropOff(settings, [point(north(DROPOFF, 50_000), old)], DROPOFF, delivered, 'd1'),
      ).toBeUndefined();
    });
  });

  describe('no stop', () => {
    const delivered = at(600);
    const near = north(DROPOFF, settings.stopRadiusMetres / 2);
    const far = north(DROPOFF, settings.stopRadiusMetres * 20);

    it('raises "delivered" while driving past', () => {
      const trail = [point(far, 560), point(near, 599)];
      const found = noStop(settings, trail, DROPOFF, delivered, 'd1');
      expect(found?.kind).toBe('no-stop');
      expect(found?.evidence.neededSeconds).toBe(settings.stopMinSeconds);
    });

    it('keeps a courier who stayed near the drop-off long enough', () => {
      const stay = settings.stopMinSeconds + 5;
      const trail = [point(far, 600 - stay - 60), point(near, 600 - stay), point(near, 600 - 1)];
      expect(noStop(settings, trail, DROPOFF, delivered, 'd1')).toBeUndefined();
    });

    it('raises nothing on fewer than two points (unknown, not evidence)', () => {
      expect(noStop(settings, [point(far, 599)], DROPOFF, delivered, 'd1')).toBeUndefined();
    });
  });

  describe('counting detectors', () => {
    it('mock location at the Market count', () => {
      const min = settings.mockMinReadings;
      expect(
        mockLocation(settings, { mockReadings: min - 1, tampered: false }, 'k'),
      ).toBeUndefined();
      expect(mockLocation(settings, { mockReadings: min, tampered: false }, 'k')?.kind).toBe(
        'mock-location',
      );
    });

    it('a tampered device is a hint', () => {
      expect(deviceTampered({ mockReadings: 0, tampered: true }, 'k')?.kind).toBe(
        'device-tampered',
      );
      expect(deviceTampered({ mockReadings: 0, tampered: false }, 'k')).toBeUndefined();
    });

    it('a shared install is two couriers or more', () => {
      expect(sharedDevice(settings, 1, 'k')).toBeUndefined();
      expect(sharedDevice(settings, 2, 'k')?.evidence.couriers).toBe(2);
    });

    it('account sharing is more installs than the Market allows', () => {
      const limit = settings.maxDevicesPerCourier;
      expect(accountSharing(settings, limit, 'c')).toBeUndefined();
      expect(accountSharing(settings, limit + 1, 'c')?.kind).toBe('account-sharing');
    });

    it('boost abuse at the Market count', () => {
      const min = settings.boostMinCount;
      expect(boostAbuse(settings, min - 1, 'c', 'd')).toBeUndefined();
      expect(boostAbuse(settings, min, 'c', 'd')?.subject).toBe('c');
    });

    it('repeated not delivered says how many couriers the failures span', () => {
      const min = settings.notDeliveredMinCount;
      expect(repeatedNotDelivered(settings, min - 1, 1, 'a', 'd')).toBeUndefined();
      expect(repeatedNotDelivered(settings, min, 3, 'a', 'd')?.evidence).toMatchObject({
        failures: min,
        couriers: 3,
      });
    });
  });

  describe('the case', () => {
    const id = '01990000-0000-7000-8000-0000000000e1' as Id<'IntegrityCase'>;

    it('gathers signals, then a person decides it once with a reason', () => {
      const opened = openCase({ id, courierId: 'c1', score: 10, at: T0 });
      const grown = addSignal(opened, 15, at(60));
      expect(grown).toMatchObject({ score: 25, signalCount: 2, version: 2, status: 'open' });
      const decided = decide(grown, {
        decision: 'require-photo',
        reason: reasonOf('  Trail jumps across town  '),
        by: 'admin-1',
        at: at(120),
        photoProofDays: settings.photoProofDays,
      });
      expect(decided).toMatchObject({ status: 'decided', decision: 'require-photo', version: 3 });
      expect(photoProofActive(decided, at(121))).toBe(true);
      expect(photoProofActive(decided, at(120).add({ hours: 24 * settings.photoProofDays }))).toBe(
        false,
      );
      expect(() =>
        decide(decided, {
          decision: 'dismiss',
          reason: 'again',
          by: 'admin-2',
          at: at(130),
          photoProofDays: settings.photoProofDays,
        }),
      ).toThrow(IntegrityDomainError);
      expect(() => addSignal(decided, 5, at(140))).toThrow(IntegrityDomainError);
    });

    it('only require-photo asks for photo proof', () => {
      const decided = decide(openCase({ id, courierId: 'c1', score: 10, at: T0 }), {
        decision: 'warn',
        reason: 'Please keep GPS on',
        by: 'admin-1',
        at: T0,
        photoProofDays: settings.photoProofDays,
      });
      expect(decided.photoProofUntil).toBeNull();
    });

    it('refuses a missing, short or control-character reason', () => {
      expect(() => reasonOf(undefined)).toThrow(IntegrityDomainError);
      expect(() => reasonOf('ok')).toThrow(IntegrityDomainError);
      expect(() => reasonOf('bad\u0007bell')).toThrow(IntegrityDomainError);
      expect(reasonOf('two\nlines ok')).toBe('two\nlines ok');
    });
  });
});

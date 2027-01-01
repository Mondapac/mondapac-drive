import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import {
  checkCodes,
  custodyPointOf,
  readsOf,
  scanCap,
  scanGuard,
  type CustodyEntry,
  type CustodyStep,
} from './custody';
import { DeliveryDomainError } from './errors';
import { codeOf, driveCode, labelsFor, legacyLabels } from './parcel-labels';
import { scanPolicyFor, type ScanningSettings, type ScanStage } from './parcel-scanning';

const DELIVERY = '0193f2c4-7a1b-7c3d-9e8f-a1b2c3d4e5f6';
const T0 = Temporal.Instant.from('2027-01-01T00:00:00Z');

function entry(
  step: CustodyStep,
  stage: ScanStage | null,
  code: string | null,
  seconds: number,
  attempt = 1,
): CustodyEntry {
  return {
    id: `id-${seconds}` as Id<'CustodyEvent'>,
    deliveryId: DELIVERY as Id<'Delivery'>,
    attempt,
    step,
    stage,
    code,
    parcelSeq: null,
    method: step === 'scanned' || step === 'wrong_parcel' ? 'camera' : null,
    reason: step === 'override' ? 'label torn' : null,
    actor: { kind: 'courier', id: 'c1' },
    point: null,
    at: T0.add({ seconds }),
  };
}

function codeOfFailure(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof DeliveryDomainError) return error.code;
    throw error;
  }
  return undefined;
}

describe('parcel labels', () => {
  it('gives a parcel without a barcode a Drive code from the delivery id', () => {
    expect(driveCode(DELIVERY, 1)).toBe('MDB2C3D4E5F601');
    expect(labelsFor(DELIVERY, undefined, 20)).toEqual([
      { seq: 1, code: driveCode(DELIVERY, 1), source: 'drive' },
    ]);
    expect(legacyLabels(DELIVERY)).toEqual(labelsFor(DELIVERY, [], 20));
  });

  it("keeps the merchant's barcodes and labels the rest", () => {
    expect(labelsFor(DELIVERY, [{ barcode: ' 9300000000017 ' }, {}], 20)).toEqual([
      { seq: 1, code: '9300000000017', source: 'merchant' },
      { seq: 2, code: driveCode(DELIVERY, 2), source: 'drive' },
    ]);
  });

  it('refuses too many parcels, a code twice and an unprintable code', () => {
    expect(() => labelsFor(DELIVERY, [{}, {}, {}], 2)).toThrow(DeliveryDomainError);
    expect(() => labelsFor(DELIVERY, [{ barcode: 'A1' }, { barcode: 'A1' }], 5)).toThrow(
      'listed twice',
    );
    expect(() => codeOf('two words')).toThrow(DeliveryDomainError);
    expect(() => codeOf('x'.repeat(65))).toThrow(DeliveryDomainError);
  });
});

describe('scan reads', () => {
  it('needs a reason for a typed-in code and refuses it when manual entry is off', () => {
    expect(readsOf([{ code: 'A1', method: 'manual', reason: ' torn ' }], true)).toEqual([
      { code: 'A1', method: 'manual', reason: 'torn' },
    ]);
    expect(codeOfFailure(() => readsOf([{ code: 'A1', method: 'manual' }], true))).toBe(
      'parcel.reason-required',
    );
    expect(
      codeOfFailure(() => readsOf([{ code: 'A1', method: 'manual', reason: 'x' }], false)),
    ).toBe('parcel.manual-entry-off');
  });

  it('counts a code read twice once and refuses an empty request', () => {
    expect(
      readsOf(
        [
          { code: 'A1', method: 'camera' },
          { code: 'A1', method: 'camera' },
        ],
        false,
      ),
    ).toHaveLength(1);
    expect(() => readsOf([], true)).toThrow(DeliveryDomainError);
  });

  it('splits codes into matched, missing and extra', () => {
    const labels = labelsFor(DELIVERY, [{ barcode: 'A1' }, { barcode: 'A2' }], 5);
    const check = checkCodes(labels, ['A2', 'B9']);
    expect(check.matched.map((l) => l.code)).toEqual(['A2']);
    expect(check.missing.map((l) => l.code)).toEqual(['A1']);
    expect(check.extra).toEqual(['B9']);
  });

  it('keeps a point to five decimals and drops one out of range', () => {
    expect(custodyPointOf({ lat: -27.4698123, lng: 153.0251987 })).toEqual({
      lat: -27.46981,
      lng: 153.0252,
    });
    expect(custodyPointOf({ lat: 91, lng: 0 })).toBeNull();
    expect(custodyPointOf(undefined)).toBeNull();
  });
});

describe('scanGuard', () => {
  const labels = labelsFor(DELIVERY, [{ barcode: 'A1' }, { barcode: 'A2' }], 5);

  it('blocks a required stage until every parcel is scanned', () => {
    expect(scanGuard('dropoff', 'required', labels, [], 1)).toEqual({
      state: 'blocked',
      code: 'parcel.scan-required',
      missing: ['A1', 'A2'],
    });
    const scanned = [entry('scanned', 'dropoff', 'A1', 1), entry('scanned', 'dropoff', 'A2', 2)];
    expect(scanGuard('dropoff', 'required', labels, scanned, 1)).toEqual({ state: 'ok' });
  });

  it('does not count scans of another stage or attempt', () => {
    const scanned = [
      entry('scanned', 'pickup', 'A1', 1),
      entry('scanned', 'pickup', 'A2', 2),
      entry('scanned', 'dropoff', 'A1', 3, 1),
      entry('scanned', 'dropoff', 'A2', 4, 1),
    ];
    expect(scanGuard('dropoff', 'required', labels, scanned, 2).state).toBe('blocked');
  });

  it('blocks on a wrong parcel even when optional, until a dispatcher overrides', () => {
    const wrong = [entry('wrong_parcel', 'dropoff', 'B9', 1)];
    expect(scanGuard('dropoff', 'optional', labels, wrong, 1)).toMatchObject({
      state: 'blocked',
      code: 'parcel.wrong-parcel',
    });
    // Right parcels scanned after it do not clear it (Hassan L2).
    const after = [
      ...wrong,
      entry('scanned', 'dropoff', 'A1', 2),
      entry('scanned', 'dropoff', 'A2', 3),
    ];
    expect(scanGuard('dropoff', 'optional', labels, after, 1).state).toBe('blocked');
    const overridden = [...after, entry('override', 'dropoff', null, 4)];
    expect(scanGuard('dropoff', 'optional', labels, overridden, 1)).toEqual({ state: 'ok' });
    // A wrong parcel after the override blocks again.
    expect(
      scanGuard(
        'dropoff',
        'optional',
        labels,
        [...overridden, entry('wrong_parcel', 'dropoff', 'B8', 5)],
        1,
      ).state,
    ).toBe('blocked');
    expect(scanGuard('dropoff', 'off', labels, wrong, 1)).toEqual({ state: 'ok' });
  });

  it('caps the scans of a stage', () => {
    expect(scanCap(20)).toBe(100);
  });

  it("lets a dispatcher's override through", () => {
    expect(
      scanGuard('pickup', 'required', labels, [entry('override', 'pickup', null, 1)], 1),
    ).toEqual({ state: 'ok' });
  });
});

describe.each(TEST_MARKET_IDS.map((id) => [id]))('scan policy in %s', (marketId) => {
  const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const scanning = registry.get(marketId).delivery.scanning as ScanningSettings;

  it('reads the Market file and lets a merchant win over an area', () => {
    const withOverrides: ScanningSettings = {
      ...scanning,
      areas: { 'area-1': { pickup: 'off', dropoff: 'off' } },
      merchants: { m1: { dropoff: 'required' } },
    };
    const base = scanPolicyFor(scanning, { serviceAreaCode: 'area-1', merchantId: 'm1' });
    expect(base.pickup).toBe(scanning.pickup);
    expect(scanPolicyFor(withOverrides, { serviceAreaCode: 'area-1', merchantId: 'm1' })).toEqual({
      pickup: 'off',
      dropoff: 'required',
      allowManualEntry: scanning.allowManualEntry,
    });
    expect(
      scanPolicyFor(withOverrides, { serviceAreaCode: 'area-2', merchantId: 'm2' }).dropoff,
    ).toBe(scanning.dropoff);
    expect(scanning.maxParcels).toBeGreaterThan(0);
  });
});

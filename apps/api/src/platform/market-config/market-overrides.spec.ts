import { Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock } from '@mondapac-drive/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_SERVICE_AREA_CONFIG_DIRS,
  testMarketId,
} from '../../../test/support/test-config';
import { SETTING_SECTIONS as DOMAIN_SECTIONS } from '../../modules/settings/domain/change';
import { loadMarketConfigs } from './market-config';
import {
  checkLeaves,
  leavesOf,
  MarketOverrides,
  SETTING_SECTIONS,
  type OverrideEntry,
} from './market-overrides';
import { MarketRegistry } from './market-registry';
import { loadServiceAreas } from './service-area-config';

const AU = testMarketId('AU');
const ZZ = testMarketId('ZZ');
const NOW = Temporal.Instant.from('2026-12-13T00:00:00Z');

function setup() {
  const clock = new FixedClock(NOW);
  const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const areas = loadServiceAreas(TEST_SERVICE_AREA_CONFIG_DIRS, TEST_MARKET_IDS);
  const overrides = new MarketOverrides(clock);
  registry.attachOverrides(overrides);
  areas.attachOverrides(overrides);
  return { clock, registry, areas, overrides };
}

let next = 0;
const entry = (
  section: OverrideEntry['section'],
  values: OverrideEntry['values'],
  effectiveFrom = NOW,
): OverrideEntry => ({
  id: `0193obp0-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`,
  section,
  values,
  effectiveFrom,
  decidedAt: NOW,
});

describe('MarketOverrides (package 69)', () => {
  it('lists the same sections as the settings module', () => {
    expect([...DOMAIN_SECTIONS]).toEqual([...SETTING_SECTIONS]);
  });

  it.each([
    [AU, 'car', 1000],
    [ZZ, 'van', 2000],
  ])('answers the file until a change starts, then the change (%s)', (market, vehicle, base) => {
    const { clock, registry, overrides } = setup();
    const path = `delivery.rateCard.vehicles.${vehicle}.baseFee`;
    overrides.set(market, [entry('rate-card', { [path]: base + 50 }, NOW.add({ hours: 1 }))]);
    const fee = () =>
      (registry.get(market).delivery.rateCard.vehicles as Record<string, { baseFee: number }>)[
        vehicle
      ]!.baseFee;
    expect(fee()).toBe(base);
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    expect(fee()).toBe(base + 50);
    // The file's own value stays the default.
    expect(
      (registry.defaults(market).delivery.rateCard.vehicles as Record<string, { baseFee: number }>)[
        vehicle
      ]!.baseFee,
    ).toBe(base);
  });

  it('puts a section back to the defaults with a change without values', () => {
    const { clock, registry, overrides } = setup();
    overrides.set(AU, [
      entry('dispatch-rules', { 'dispatch.maxRounds': 9 }),
      entry('dispatch-rules', null, NOW.add({ minutes: 5 })),
    ]);
    expect(registry.get(AU).dispatch.maxRounds).toBe(9);
    clock.advance(Temporal.Duration.from({ minutes: 5 }));
    expect(registry.get(AU).dispatch.maxRounds).toBe(5);
  });

  it('keeps one Market apart from another', () => {
    const { registry, overrides } = setup();
    overrides.set(AU, [entry('dispatch-rules', { 'dispatch.searchRadiusMetres': 12_000 })]);
    expect(registry.get(AU).dispatch.searchRadiusMetres).toBe(12_000);
    expect(registry.get(ZZ).dispatch.searchRadiusMetres).toBe(5000);
  });

  it('leaves a section at its defaults when its change breaks the Market rules', () => {
    const { registry, overrides } = setup();
    overrides.set(ZZ, [
      entry('dispatch-rules', { 'dispatch.maxRounds': 500 }),
      entry('service-level', { 'delivery.serviceLevel.onTimeTargetPercent': 97 }),
    ]);
    expect(registry.get(ZZ).dispatch.maxRounds).toBe(3);
    expect(registry.get(ZZ).delivery.serviceLevel.onTimeTargetPercent).toBe(97);
  });

  it.each([AU, ZZ])(
    'previews a change by the file rules over the changes in force (%s)',
    (market) => {
      const { registry, areas, overrides } = setup();
      const defaults = registry.defaults(market);
      const known = areas.defaultsOf(market);
      expect(
        overrides.preview(market, defaults, 'dispatch-rules', { 'dispatch.maxRounds': 4 }, known),
      ).toEqual([]);
      expect(
        overrides.preview(market, defaults, 'dispatch-rules', { 'dispatch.maxRounds': 0 }, known),
      ).toEqual([expect.stringMatching(/^dispatch\.maxRounds: /)]);
      expect(
        overrides.preview(market, defaults, 'dispatch-rules', { 'dispatch.code': 'XX' }, known),
      ).toEqual(['dispatch.code: not a setting of dispatch-rules']);
      expect(
        overrides.preview(market, defaults, 'dispatch-rules', { 'dispatch.maxRounds': '4' }, known),
      ).toEqual(['dispatch.maxRounds: must be integer']);
      expect(
        overrides.preview(
          market,
          defaults,
          'recipient-texts',
          { 'notifications.sms.templates.delivered': 'Delivered {nonsense}' },
          known,
        ),
      ).toHaveLength(1);
    },
  );

  it('accepts operating hours and checks them by the file rules', () => {
    const { registry, areas, overrides } = setup();
    const week = {
      mon: { open: '08:00', close: '20:00' },
      tue: null,
      wed: null,
      thu: null,
      fri: null,
      sat: null,
      sun: null,
    };
    const hours = { week, closedDates: [{ date: '2026-12-25', label: 'Christmas Day' }] };
    const path = 'delivery.operatingHours';
    const defaults = registry.defaults(AU);
    expect(overrides.preview(AU, defaults, 'operating-hours', { [path]: hours }, [])).toEqual([]);
    expect(
      overrides.preview(
        AU,
        defaults,
        'operating-hours',
        { [path]: { ...hours, week: { ...week, mon: { open: '20:00', close: '08:00' } } } },
        areas.defaultsOf(AU),
      ),
    ).toEqual(['delivery.operatingHours.week.mon.close: open must be before close']);
    overrides.set(AU, [entry('operating-hours', { [path]: hours })]);
    expect(registry.get(AU).delivery.operatingHours?.week.mon).toEqual({
      open: '08:00',
      close: '20:00',
    });
    overrides.set(AU, [entry('operating-hours', { [path]: null })]);
    expect(registry.get(AU).delivery.operatingHours).toBeUndefined();
  });

  it('takes a service area out of service and back (ZZ has one off by file)', () => {
    const { areas, overrides } = setup();
    expect(areas.areaFor(ZZ, '1500')?.deliveryEnabled).toBe(true);
    expect(areas.areaFor(ZZ, '2500')?.deliveryEnabled).toBe(false);
    overrides.set(ZZ, [
      entry('service-areas', {
        'areas.zz-central.deliveryEnabled': false,
        'areas.zz-coast.deliveryEnabled': true,
      }),
    ]);
    expect(areas.areaFor(ZZ, '1500')?.deliveryEnabled).toBe(false);
    expect(areas.areasOf(ZZ)).toEqual([
      { code: 'zz-central', deliveryEnabled: false },
      { code: 'zz-coast', deliveryEnabled: true },
    ]);
    expect(areas.defaultsOf(ZZ)[0]?.deliveryEnabled).toBe(true);
    expect(areas.postcodesOf(ZZ, 'zz-central')).toEqual(['1000001-1000002', '1000-1999', 'ZZ19AA']);
  });

  it('lists the rate card leaves of the vehicles the Market offers', () => {
    const { registry, areas } = setup();
    const paths = (market: typeof AU) =>
      leavesOf('rate-card', registry.defaults(market), areas.defaultsOf(market)).map(
        (leaf) => leaf.path,
      );
    expect(paths(AU)).toContain('delivery.rateCard.vehicles.bicycle.perKm');
    expect(paths(ZZ)).not.toContain('delivery.rateCard.vehicles.bicycle.perKm');
    expect(
      checkLeaves(
        'rate-card',
        { 'delivery.rateCard.vehicles.bicycle.perKm': 1 },
        registry.defaults(ZZ),
        [],
      ),
    ).toEqual(['delivery.rateCard.vehicles.bicycle.perKm: not a setting of rate-card']);
  });
});

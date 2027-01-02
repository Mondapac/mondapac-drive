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
  insideBoundary,
  leavesOf,
  polygonOf,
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

  it.each([
    [AU, 'car'],
    [ZZ, 'van'],
  ])('reads courier pay as it stood at an earlier instant (%s)', (market, vehicle) => {
    const { clock, registry, overrides } = setup();
    const path = `payouts.earnings.vehicles.${vehicle}.perDelivery`;
    const before = (
      registry.get(market).payouts.earnings.vehicles as Record<string, { perDelivery: number }>
    )[vehicle]!.perDelivery;
    overrides.set(market, [entry('courier-pay', { [path]: before + 75 }, NOW.add({ hours: 1 }))]);
    clock.advance(Temporal.Duration.from({ hours: 2 }));
    const pay = (at?: Temporal.Instant) =>
      (
        (at === undefined ? registry.get(market) : registry.getAt(market, at)).payouts.earnings
          .vehicles as Record<string, { perDelivery: number }>
      )[vehicle]!.perDelivery;
    expect(pay()).toBe(before + 75);
    expect(pay(NOW.add({ minutes: 30 }))).toBe(before);
    expect(pay(NOW.add({ minutes: 90 }))).toBe(before + 75);
    // A read of the past does not displace the configuration of now.
    expect(pay()).toBe(before + 75);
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
      { code: 'zz-central', deliveryEnabled: false, boundary: null },
      { code: 'zz-coast', deliveryEnabled: true, boundary: null },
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

  describe.each([
    ['AU', AU],
    ['ZZ', ZZ],
  ])('the follow-up sections in %s', (_code, market) => {
    it('switches dispatch to manual and refuses a mode the Market does not know', () => {
      const { registry, areas, overrides } = setup();
      expect(registry.get(market).dispatch.mode).toBe('automatic');
      const defaults = registry.defaults(market);
      const areaList = areas.defaultsOf(market);
      expect(
        overrides.preview(
          market,
          defaults,
          'dispatch-rules',
          { 'dispatch.mode': 'robot' },
          areaList,
        ),
      ).toEqual([expect.stringContaining('dispatch.mode')]);
      overrides.set(market, [entry('dispatch-rules', { 'dispatch.mode': 'manual' })]);
      expect(registry.get(market).dispatch.mode).toBe('manual');
    });

    it('narrows the vehicle types and edits the required documents, by the file rules', () => {
      const { registry, areas, overrides } = setup();
      const defaults = registry.defaults(market);
      const areaList = areas.defaultsOf(market);
      const types = Object.keys(defaults.delivery.rateCard.vehicles);
      const preview = (values: Record<string, unknown>) =>
        overrides.preview(market, defaults, 'courier-rules', values, areaList);
      expect(preview({ 'fleet.vehicleTypes': ['boat'] })).not.toEqual([]);
      expect(preview({ 'fleet.vehicleTypes': [] })).not.toEqual([]);
      const missing = ['bicycle', 'motorbike', 'car', 'van'].find((type) => !types.includes(type));
      if (missing !== undefined) {
        expect(preview({ 'fleet.vehicleTypes': [missing] })).not.toEqual([]);
      }
      const twice = [...defaults.fleet.documents, defaults.fleet.documents[0]];
      expect(preview({ 'fleet.documents': twice })).not.toEqual([]);
      const fewer = defaults.fleet.documents.filter(
        (document) => document.type !== defaults.fleet.businessIdDocumentType,
      );
      expect(preview({ 'fleet.documents': fewer })).not.toEqual([]);
      // The vetting floor (security review M1/M2): a mandatory document stays, with its expiry
      // and scope.
      const mandatory = defaults.fleet.mandatoryDocuments ?? [];
      expect(mandatory.length).toBeGreaterThan(0);
      const first = mandatory[0]!;
      const changed = (patch: Record<string, unknown> | null) =>
        preview({
          'fleet.documents': defaults.fleet.documents.flatMap((d) =>
            d.type !== first ? [d] : patch === null ? [] : [{ ...d, ...patch }],
          ),
        });
      expect(changed(null)).toEqual([expect.stringContaining(first)]);
      expect(changed({ expires: false })).toEqual([expect.stringContaining(first)]);
      expect(changed({ employmentTypes: ['employee'] })).toEqual([expect.stringContaining(first)]);
      expect(changed({ coldChainOnly: true })).toEqual([expect.stringContaining(first)]);
      const optional = defaults.fleet.documents.find(
        (d) => !mandatory.includes(d.type) && d.type !== defaults.fleet.businessIdDocumentType,
      )!;
      const kept = defaults.fleet.documents.filter((d) => d.type !== optional.type);
      expect(preview({ 'fleet.vehicleTypes': [types[0]], 'fleet.documents': kept })).toEqual([]);
      overrides.set(market, [
        entry('courier-rules', { 'fleet.vehicleTypes': [types[0]], 'fleet.documents': kept }),
      ]);
      expect(registry.get(market).fleet.vehicleTypes).toEqual([types[0]]);
      expect(registry.get(market).fleet.documents).toEqual(kept);
    });

    it('edits the planner windows by the file rules', () => {
      const { registry, areas, overrides } = setup();
      const defaults = registry.defaults(market);
      const areaList = areas.defaultsOf(market);
      const overlapping = [
        { start: '09:00', end: '12:00' },
        { start: '11:00', end: '14:00' },
      ];
      expect(
        overrides.preview(
          market,
          defaults,
          'planner',
          { 'dispatch.planner.windows': overlapping },
          areaList,
        ),
      ).not.toEqual([]);
      expect(
        checkLeaves('planner', { 'dispatch.planner.windows': { start: '09:00' } }, defaults, []),
      ).toEqual(['dispatch.planner.windows: must be list']);
      const windows = [{ start: '10:00', end: '16:00' }];
      overrides.set(market, [
        entry('planner', {
          'dispatch.planner.windows': windows,
          'dispatch.planner.roadFactor': 1.5,
        }),
      ]);
      expect(registry.get(market).dispatch.planner.windows).toEqual(windows);
      expect(registry.get(market).dispatch.planner.roadFactor).toBe(1.5);
    });

    it('changes courier pay for the vehicles the Market rates, and nothing else', () => {
      const { registry, areas, overrides } = setup();
      const defaults = registry.defaults(market);
      const paths = leavesOf('courier-pay', defaults, areas.defaultsOf(market)).map(
        (leaf) => leaf.path,
      );
      for (const vehicle of Object.keys(defaults.payouts.earnings.vehicles)) {
        expect(paths).toContain(`payouts.earnings.vehicles.${vehicle}.perDelivery`);
      }
      expect(paths).not.toContain('payouts.minimumPayout');
      const [vehicle] = Object.keys(defaults.payouts.earnings.vehicles) as ['car'];
      const path = `payouts.earnings.vehicles.${vehicle}.perDelivery`;
      expect(overrides.preview(market, defaults, 'courier-pay', { [path]: -1 }, [])).not.toEqual(
        [],
      );
      overrides.set(market, [entry('courier-pay', { [path]: 999 })]);
      expect(registry.get(market).payouts.earnings.vehicles[vehicle]?.perDelivery).toBe(999);
    });

    it('narrows an area by a drawn boundary, which the postcodes still bound', () => {
      const { areas, overrides } = setup();
      const [area] = areas.defaultsOf(market);
      const code = area!.code;
      const square = [
        [150, -30],
        [151, -30],
        [151, -29],
        [150, -29],
      ];
      expect(areas.covers(market, code, { lat: -40, lng: 100 })).toBe(true);
      overrides.set(market, [entry('service-areas', { [`areas.${code}.boundary`]: square })]);
      expect(areas.boundaryOf(market, code)).toHaveLength(4);
      expect(areas.covers(market, code, { lat: -29.5, lng: 150.5 })).toBe(true);
      expect(areas.covers(market, code, { lat: -40, lng: 100 })).toBe(false);
      overrides.set(market, [entry('service-areas', { [`areas.${code}.boundary`]: null })]);
      expect(areas.covers(market, code, { lat: -40, lng: 100 })).toBe(true);
    });
  });

  it('takes a boundary of 3 to 200 corners with an area, and nothing else', () => {
    expect(
      polygonOf([
        [0, 0],
        [1, 0],
        [1, 1],
      ]),
    ).toHaveLength(3);
    expect(
      polygonOf([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ]),
    ).toHaveLength(3);
    expect(
      polygonOf([
        [0, 0],
        [1, 0],
      ]),
    ).toBeUndefined();
    expect(
      polygonOf([
        [0, 0],
        [1, 1],
        [2, 2],
      ]),
    ).toBeUndefined();
    expect(
      polygonOf([
        [0, 0],
        [1, 0],
        [1, 91],
      ]),
    ).toBeUndefined();
    expect(
      polygonOf([
        [0, 0],
        [1, 0],
        ['1', 1],
      ]),
    ).toBeUndefined();
    expect(polygonOf({ 0: [0, 0] })).toBeUndefined();
    const many = Array.from({ length: 201 }, (_, i) => [
      Math.cos((i / 201) * 2 * Math.PI),
      Math.sin((i / 201) * 2 * Math.PI),
    ]);
    expect(polygonOf(many)).toBeUndefined();
    expect(polygonOf(many.slice(0, 200))).toHaveLength(200);
    const ring = polygonOf([
      [0, 0],
      [2, 0],
      [2, 2],
      [1, 1],
      [0, 2],
    ])!;
    expect(insideBoundary([0.5, 0.5], ring)).toBe(true);
    expect(insideBoundary([1, 1.5], ring)).toBe(false);
    expect(
      checkLeaves('service-areas', { 'areas.x.boundary': [[0, 0]] }, {} as never, [
        { code: 'x', deliveryEnabled: true },
      ]),
    ).toEqual(['areas.x.boundary: must be polygon']);
  });
});

// Panel gaps (2026-12-16): surcharges, the bad-weather switch, admin session times and an area's
// own hours, on both Markets.
describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('more settings sections in %s', (_code, market) => {
  it('applies surcharges and the weather switch, each from its own section', () => {
    const { registry, overrides } = setup();
    const windows = [{ days: ['sat', 'sun'], start: '11:00', end: '14:00' }];
    overrides.set(market, [
      entry('surcharges', {
        'delivery.surcharges.peak.bps': 1200,
        'delivery.surcharges.peak.windows': windows,
        'delivery.surcharges.weather.bps': 2500,
      }),
      entry('weather', { 'delivery.surcharges.weather.active': true }),
    ]);
    const { surcharges } = registry.get(market).delivery;
    expect(surcharges.peak).toEqual({ bps: 1200, windows });
    expect(surcharges.weather).toEqual({ bps: 2500, active: true });
  });

  it('refuses a peak window that ends before it starts, and a weather leaf in surcharges', () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    expect(
      overrides.preview(
        market,
        defaults,
        'surcharges',
        { 'delivery.surcharges.peak.windows': [{ days: ['mon'], start: '19:00', end: '17:00' }] },
        [],
      ),
    ).toEqual(['delivery.surcharges.peak.windows.0.end: start must be before end']);
    expect(
      checkLeaves('surcharges', { 'delivery.surcharges.weather.active': true }, defaults, []),
    ).toEqual(['delivery.surcharges.weather.active: not a setting of surcharges']);
  });

  it('lets admin sessions get shorter, never longer than the Market file', () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    const file = defaults.identity.sessions.admin!;
    const idle = 'identity.sessions.admin.idleTimeoutMinutes';
    expect(overrides.preview(market, defaults, 'sign-in', { [idle]: 15 }, [])).toEqual([]);
    expect(
      overrides.preview(market, defaults, 'sign-in', { [idle]: file.idleTimeoutMinutes + 1 }, []),
    ).toEqual([`${idle}: must not be longer than the Market's ${file.idleTimeoutMinutes} minutes`]);
    expect(overrides.preview(market, defaults, 'sign-in', { [idle]: 2 }, [])).toEqual([
      `${idle}: must be at least 5 minutes`,
    ]);
    overrides.set(market, [entry('sign-in', { [idle]: 15 })]);
    expect(registry.get(market).identity.sessions.admin?.idleTimeoutMinutes).toBe(15);
  });

  it("gives an area its own hours, and back to the Market's", () => {
    const { registry, overrides, areas } = setup();
    const code = areas.defaultsOf(market)[0]!.code;
    const path = `delivery.areaHours.${code}`;
    const day = { open: '09:00', close: '17:00' };
    const hours = {
      week: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: null, sun: null },
      closedDates: [],
    };
    expect(
      leavesOf('operating-hours', registry.defaults(market), areas.defaultsOf(market)),
    ).toContainEqual({
      path,
      kind: 'json',
    });
    overrides.set(market, [entry('operating-hours', { [path]: hours })]);
    expect(registry.get(market).delivery.areaHours[code]).toEqual(hours);
    overrides.set(market, [entry('operating-hours', { [path]: null })]);
    expect(registry.get(market).delivery.areaHours).toEqual({});
  });

  it('lists the recipient texts with the arriving SMS and the translations (package 81)', () => {
    const { registry, areas } = setup();
    const leaves = leavesOf('recipient-texts', registry.defaults(market), areas.defaultsOf(market));
    expect(leaves).toEqual([
      { path: 'notifications.sms.templates.booked', kind: 'text' },
      { path: 'notifications.sms.templates.on_the_way', kind: 'text' },
      { path: 'notifications.sms.templates.arriving', kind: 'text' },
      { path: 'notifications.sms.templates.delivered', kind: 'text' },
      { path: 'notifications.sms.templates.failed', kind: 'text' },
      { path: 'notifications.sms.templates.delayed', kind: 'text' },
      { path: 'notifications.sms.arriving.enabled', kind: 'boolean' },
      { path: 'notifications.sms.arriving.radiusMetres', kind: 'integer' },
      { path: 'notifications.sms.translations', kind: 'json' },
      { path: 'safety.nightDrop.text', kind: 'text' },
    ]);
  });

  it('switches the arriving SMS, sets its distance and adds a language', () => {
    const { registry, overrides } = setup();
    const fa = {
      templates: {
        booked: 'ثبت شد {reference} {trackingUrl}',
        on_the_way: 'در راه {trackingUrl}',
        arriving: 'نزدیک است {trackingUrl}',
        delivered: 'تحویل شد {reference}',
        failed: 'تحویل نشد {reference}',
      },
      pinText: 'رمز {pin}',
      optOutText: 'لغو با STOP',
    };
    overrides.set(market, [
      entry('recipient-texts', {
        'notifications.sms.arriving.enabled': true,
        'notifications.sms.arriving.radiusMetres': 750,
        'notifications.sms.templates.arriving': 'Nearly there {reference} {trackingUrl}',
        'notifications.sms.translations': { fa },
      }),
    ]);
    const { sms } = registry.get(market).notifications;
    expect(sms.arriving).toEqual({ enabled: true, radiusMetres: 750 });
    expect(sms.templates.arriving).toBe('Nearly there {reference} {trackingUrl}');
    expect(sms.translations).toEqual({ fa });
  });

  it('refuses an arriving radius out of range and a translation with a link', () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    expect(
      overrides.preview(
        market,
        defaults,
        'recipient-texts',
        { 'notifications.sms.arriving.radiusMetres': 20 },
        [],
      ),
    ).toEqual([expect.stringMatching(/^notifications\.sms\.arriving\.radiusMetres: /)]);
    const bad = {
      templates: {
        booked: 'b {trackingUrl}',
        on_the_way: 'o',
        arriving: 'a',
        delivered: 'visit www.evil.example',
        failed: 'f',
      },
      pinText: '{pin}',
      optOutText: 'STOP',
    };
    expect(
      overrides.preview(
        market,
        defaults,
        'recipient-texts',
        { 'notifications.sms.translations': { fr: bad } },
        [],
      ),
    ).toHaveLength(1);
    expect(
      checkLeaves('recipient-texts', { 'notifications.sms.language': 'fa' }, defaults, []),
    ).toEqual(['notifications.sms.language: not a setting of recipient-texts']);
  });
});

// Package 81 (Hassan L4): the cold-chain limit moved from smart-dispatch (one admin) to
// cold-chain-dispatch (two admins).
describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('the cold-chain dispatch section in %s', (_code, market) => {
  const cold = { priority: true, maxMinutes: { chilled: 30, frozen: 20 } };

  it('holds the cold-chain limit, which smart-dispatch no longer does', () => {
    const { registry } = setup();
    const defaults = registry.defaults(market);
    const paths = (section: Parameters<typeof leavesOf>[0]) =>
      leavesOf(section, defaults, []).map((leaf) => leaf.path);
    expect(paths('cold-chain-dispatch')).toEqual(['dispatch.smart.coldChain']);
    expect(paths('smart-dispatch')).not.toContain('dispatch.smart.coldChain');
    expect(
      checkLeaves('smart-dispatch', { 'dispatch.smart.coldChain': cold }, defaults, []),
    ).toEqual(['dispatch.smart.coldChain: not a setting of smart-dispatch']);
  });

  it('applies a change of the new section', () => {
    const { registry, overrides } = setup();
    overrides.set(market, [entry('cold-chain-dispatch', { 'dispatch.smart.coldChain': cold })]);
    expect(registry.get(market).dispatch.smart.coldChain).toEqual(cold);
  });

  it('holds the phase 2 switches and numbers in smart-dispatch (handoff 82)', () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    const paths = leavesOf('smart-dispatch', defaults, []).map((leaf) => leaf.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'dispatch.smart.batch.state',
        'dispatch.smart.batch.intervalSeconds',
        'dispatch.smart.soonFree.withinMinutes',
        'dispatch.smart.stacking.maxOrders',
        'dispatch.smart.stacking.detourMaxMinutes',
      ]),
    );
    overrides.set(market, [
      entry('smart-dispatch', {
        'dispatch.smart.stacking.state': 'on',
        'dispatch.smart.stacking.maxOrders': 3,
        'dispatch.smart.batch.intervalSeconds': 30,
      }),
    ]);
    const smart = registry.get(market).dispatch.smart;
    expect(smart.stacking).toMatchObject({ state: 'on', maxOrders: 3 });
    expect(smart.batch.intervalSeconds).toBe(30);
  });

  it('applies a stored smart-dispatch change without the leaf it no longer holds', () => {
    const { registry, overrides } = setup();
    const before = registry.defaults(market).dispatch.smart;
    overrides.set(market, [
      entry('smart-dispatch', {
        'dispatch.smart.employeeLeadMinutes': before.employeeLeadMinutes + 1,
        'dispatch.smart.coldChain': cold,
      }),
    ]);
    const smart = registry.get(market).dispatch.smart;
    expect(smart.employeeLeadMinutes).toBe(before.employeeLeadMinutes + 1);
    expect(smart.coldChain).toEqual(before.coldChain);
  });
});

// AI gateway lite (package 84): the Market's AI switches, caps and models, on both Markets.
describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('the AI section in %s', (_code, market) => {
  it('switches a capability on, sets the caps and picks a catalogue model', () => {
    const { registry, overrides } = setup();
    overrides.set(market, [
      entry('ai', {
        'ai.capabilities': { 'reporting.ops-summary': true },
        'ai.caps.marketDayMicroUsd': 2_000_000,
        'ai.caps.marketMonthMicroUsd': 30_000_000,
        'ai.caps.capabilityDayMicroUsd': { 'reporting.ops-summary': 500_000 },
        'ai.models.write': ['claude-haiku-5-5'],
      }),
    ]);
    const { ai } = registry.get(market);
    expect(ai.capabilities).toEqual({ 'reporting.ops-summary': true });
    expect(ai.caps).toEqual({
      marketDayMicroUsd: 2_000_000,
      marketMonthMicroUsd: 30_000_000,
      capabilityDayMicroUsd: { 'reporting.ops-summary': 500_000 },
    });
    expect(ai.models.write).toEqual(['claude-haiku-5-5']);
    // The residency of the Market file is not a setting.
    expect(ai.routing).toEqual(registry.defaults(market).ai.routing);
  });

  it("sets the route kinds allowed outside the region and each capability's routes (package 85)", () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    overrides.set(market, [
      entry('ai', {
        'ai.outsideRegion': ['anthropic-api', 'openai-api'],
        'ai.routes': {
          'reporting.ops-summary': [
            'bedrock-mantle/anthropic.claude-haiku-5-5',
            'openai-api/gpt-6-luna',
            'gemini-api/gemini-3.8-flash',
          ],
        },
      }),
    ]);
    const { ai } = registry.get(market);
    expect(ai.outsideRegion).toEqual(['anthropic-api', 'openai-api']);
    expect(ai.routes['reporting.ops-summary']).toHaveLength(3);
    expect(checkLeaves('ai', { 'ai.outsideRegion': ['example-api'] }, defaults, [])).toEqual([
      'ai.outsideRegion: must name route kinds of the approved catalogue',
    ]);
    expect(
      checkLeaves(
        'ai',
        { 'ai.routes': { 'reporting.ops-summary': ['openai-api/https://evil.example'] } },
        defaults,
        [],
      ),
    ).toEqual(['ai.routes: must name routes of the approved catalogue']);
    // More than three routes, or one twice, is refused by the Market file's rules.
    expect(
      overrides.preview(
        market,
        defaults,
        'ai',
        {
          'ai.routes': {
            'reporting.ops-summary': ['openai-api/gpt-6-luna', 'openai-api/gpt-6-luna'],
          },
        },
        [],
      ),
    ).not.toEqual([]);
  });

  it('applies the emergency stop', () => {
    const { registry, overrides } = setup();
    overrides.set(market, [entry('ai', { 'ai.stopped': true })]);
    expect(registry.get(market).ai.stopped).toBe(true);
  });

  it('refuses a model outside the catalogue, a negative cap and the residency leaf', () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    expect(checkLeaves('ai', { 'ai.models.write': ['gpt-x'] }, defaults, [])).toEqual([
      'ai.models.write: must name models of the approved catalogue',
    ]);
    expect(
      overrides.preview(market, defaults, 'ai', { 'ai.caps.marketDayMicroUsd': -1 }, []),
    ).not.toEqual([]);
    expect(checkLeaves('ai', { 'ai.routing.regions': ['us-east-1'] }, defaults, [])).toEqual([
      'ai.routing.regions: not a setting of ai',
    ]);
  });
});

describe.each([AU, ZZ])('the seller SLA section in %s (handoff 101)', (market) => {
  it('lists the gating switch, the wait tolerance and the SLA numbers', () => {
    const { registry } = setup();
    const paths = leavesOf('seller-sla', registry.defaults(market), []).map((leaf) => leaf.path);
    expect(paths).toEqual([
      'delivery.sellers.sla.readyGating',
      'delivery.sellers.latePickupMinutes',
      'delivery.sellers.sla.defaultPrepMinutes',
      'delivery.sellers.sla.maxPrepMinutes',
      'delivery.sellers.sla.offerLeadMinutes',
      'delivery.sellers.sla.prepGraceMinutes',
      'delivery.sellers.sla.prepOnTimeTargetPercent',
      'delivery.sellers.sla.notReadyMaxPercent',
      'delivery.sellers.sla.waitTargetMinutes',
    ]);
  });

  it('turns gating on at run time and refuses a state or a prep time the file forbids', () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    expect(defaults.delivery.sellers.sla.readyGating).toBe('shadow');
    overrides.set(market, [
      entry('seller-sla', {
        'delivery.sellers.sla.readyGating': 'on',
        'delivery.sellers.sla.offerLeadMinutes': 4,
      }),
    ]);
    expect(registry.get(market).delivery.sellers.sla.readyGating).toBe('on');
    expect(registry.get(market).delivery.sellers.sla.offerLeadMinutes).toBe(4);
    expect(
      overrides.preview(
        market,
        defaults,
        'seller-sla',
        { 'delivery.sellers.sla.readyGating': 'always' },
        [],
      ),
    ).not.toEqual([]);
    expect(
      overrides.preview(
        market,
        defaults,
        'seller-sla',
        {
          'delivery.sellers.sla.defaultPrepMinutes': 200,
          'delivery.sellers.sla.maxPrepMinutes': 100,
        },
        [],
      ),
    ).not.toEqual([]);
    expect(checkLeaves('seller-sla', { 'delivery.rateCard.minimumFare': 0 }, defaults, [])).toEqual(
      ['delivery.rateCard.minimumFare: not a setting of seller-sla'],
    );
  });
});

// Handoff 92: the incidents section (types, sources, money limits), two admins.
describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('the incidents section in %s', (_code, market) => {
  it('applies a change of a type and a limit', () => {
    const { registry, overrides } = setup();
    overrides.set(market, [
      entry('incidents', {
        'incidents.types.late.enabled': false,
        'incidents.types.late.slaHours': 6,
        'incidents.credit.approvalThreshold': 100,
      }),
    ]);
    const config = registry.get(market);
    expect(config.incidents.types.late).toEqual({ enabled: false, slaHours: 6 });
    expect(config.incidents.credit.approvalThreshold).toBe(100);
  });

  it('refuses a threshold above the cap, a zero SLA and an unknown type', () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    expect(
      overrides.preview(
        market,
        defaults,
        'incidents',
        { 'incidents.credit.approvalThreshold': defaults.incidents.credit.maxAmount + 1 },
        [],
      ).length,
    ).toBeGreaterThan(0);
    expect(
      overrides.preview(market, defaults, 'incidents', { 'incidents.types.late.slaHours': 0 }, [])
        .length,
    ).toBeGreaterThan(0);
    expect(
      checkLeaves('incidents', { 'incidents.types.theft.enabled': true }, defaults, []),
    ).toEqual(['incidents.types.theft.enabled: not a setting of incidents']);
    expect(checkLeaves('incidents', { 'incidents.mode': 'on' }, defaults, [])).toEqual([
      'incidents.mode: not a setting of incidents',
    ]);
  });
});

// Address memory and automatic arrival (package 94), on both Markets.
describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('the places section in %s', (_code, market) => {
  it('starts in shadow and takes new values', () => {
    const { registry, overrides } = setup();
    expect(registry.defaults(market).places.autoArrival.mode).toBe('shadow');
    overrides.set(market, [
      entry('places', { 'places.autoArrival.mode': 'on', 'places.notes.maxLength': 100 }),
    ]);
    expect(registry.get(market).places.autoArrival.mode).toBe('on');
    expect(registry.get(market).places.notes.maxLength).toBe(100);
  });

  it('refuses a value out of range and an unknown mode', () => {
    const { registry, overrides } = setup();
    const defaults = registry.defaults(market);
    for (const values of [
      { 'places.autoArrival.radiusMetres': 5 },
      { 'places.autoArrival.mode': 'maybe' },
      { 'places.learnedPin.minSamples': 40 },
    ]) {
      expect(overrides.preview(market, defaults, 'places', values, [])).not.toEqual([]);
    }
  });
});

import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { boundaryValue, cornerOf, cornersFrom } from './boundary-editor.tsx';
import { hoursFrom, hoursValue } from './hours-editor.tsx';
import { windowsFrom, windowsValue } from './windows-editor.tsx';
import { cardsOf, fieldOf, SETTING_PAGES } from './pages.ts';
import { overridesFrom, overridesValue } from './scanning-editor.tsx';
import { previewQuote } from './quote-preview.ts';
import { settingsGroups, visibleSettings } from './settings-nav.ts';
import type { SettingLeaf } from './types.ts';
import { displayOf, exponentOf, scaledText, scaledValue, valueOf } from './units.ts';
import { tomorrowIn } from './when.ts';

// Keys built at run time, as the pages build them.
const t = createTranslator({ locale: 'en', messages }) as unknown as (
  key: string,
  values?: Record<string, string>,
) => string;
const leaf = (path: string, value: unknown): SettingLeaf => ({
  path,
  kind: typeof value === 'number' ? 'integer' : typeof value === 'boolean' ? 'boolean' : 'text',
  value,
  defaultValue: value,
});

describe('units', () => {
  it('reads the minor units of a currency', () => {
    expect(exponentOf('AUD')).toBe(2);
    expect(exponentOf('NZD')).toBe(2);
    expect(exponentOf('JPY')).toBe(0);
  });

  it('turns minor units into text and back without a float', () => {
    expect(scaledText(1050, 2)).toBe('10.50');
    expect(scaledText(5, 2)).toBe('0.05');
    expect(scaledText(42, 0)).toBe('42');
    expect(scaledValue('10.5', 2)).toBe(1050);
    expect(scaledValue(' 0.07 ', 2)).toBe(7);
    expect(scaledValue('10.505', 2)).toBeNull();
    expect(scaledValue('-1', 2)).toBeNull();
    expect(scaledValue('1e3', 2)).toBeNull();
    expect(scaledValue('', 2)).toBeNull();
  });

  it('shows money in the currency, metres as km and basis points as percent', () => {
    expect(displayOf('money', 1000, 'AUD')).toBe('10.00');
    expect(valueOf('money', '12.34', 'AUD')).toBe(1234);
    expect(displayOf('km', 8000, 'AUD')).toBe('8.000');
    expect(valueOf('km', '2.5', 'NZD')).toBe(2500);
    expect(displayOf('bps', 1000, 'AUD')).toBe('10.00');
    expect(valueOf('bps', '12.5', 'AUD')).toBe(1250);
    expect(valueOf('percent', '95.5', 'AUD')).toBe(95.5);
    expect(displayOf('percent', 90, 'AUD')).toBe('90');
    expect(valueOf('minutes', '45', 'AUD')).toBe(45);
    expect(valueOf('minutes', '4.5', 'AUD')).toBeNull();
    expect(valueOf('toggle', true, 'AUD')).toBe(true);
    expect(valueOf('text', 'Hello', 'AUD')).toBe('Hello');
  });
});

describe('quote preview', () => {
  // Same rule as delivery/domain/pricing.ts: half up at each scaling.
  it('prices a tax-inclusive Market (AU-like)', () => {
    const quote = previewQuote(
      {
        baseFee: 1000,
        perKm: 150,
        coldChainFee: 300,
        scheduledDiscountBps: 1000,
        taxRateBps: 1000,
        pricesIncludeTax: true,
      },
      5500,
      true,
    );
    // 1000 + 825 + 300 = 2125; discount 212.5 -> 213; price 1912; tax 1912 * 1000 / 11000.
    expect(quote.discount).toBe(213n);
    expect(quote.total).toBe(1912n);
    expect(quote.tax).toBe(174n);
  });

  it('adds tax on top in a Market that quotes without it (ZZ-like)', () => {
    const quote = previewQuote(
      {
        baseFee: 2000,
        perKm: 100,
        coldChainFee: 0,
        scheduledDiscountBps: 0,
        taxRateBps: 1500,
        pricesIncludeTax: false,
      },
      1000,
      false,
    );
    expect(quote.discount).toBe(0n);
    expect(quote.tax).toBe(315n);
    expect(quote.total).toBe(2415n);
  });
});

describe('pages', () => {
  it('lays out a rate card by the vehicles the Market has', () => {
    const cards = cardsOf('rate-card', [
      leaf('delivery.rateCard.vehicles.motorbike.baseFee', 800),
      leaf('delivery.rateCard.vehicles.motorbike.perKm', 100),
      leaf('delivery.rateCard.vehicles.van.baseFee', 2000),
      leaf('delivery.rateCard.vehicles.van.perKm', 150),
      leaf('delivery.rateCard.coldChainSurcharge.frozen', 500),
      leaf('delivery.rateCard.scheduledDiscountBps', 1000),
      leaf('some.future.leaf', 1),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['vehicle-motorbike', 'vehicle-van', 'extras']);
    expect(cards.flatMap((card) => card.fields).map((spec) => spec.path)).not.toContain(
      'some.future.leaf',
    );
  });

  it('names an area with its postcodes', () => {
    const spec = fieldOf('areas.zz-central.deliveryEnabled', new Map([['zz-central', ['ZZ1']]]));
    expect(spec?.unit).toBe('toggle');
    expect(spec?.helpValues).toEqual({ postcodes: 'ZZ1' });
  });

  it('has a label and help for every field it knows, and a page for every section', () => {
    const paths = [
      'delivery.rateCard.vehicles.car.baseFee',
      'delivery.rateCard.vehicles.car.perKm',
      'delivery.rateCard.coldChainSurcharge.ambient',
      'delivery.rateCard.coldChainSurcharge.chilled',
      'delivery.rateCard.coldChainSurcharge.frozen',
      'delivery.rateCard.scheduledDiscountBps',
      'dispatch.offerTimeoutSeconds',
      'dispatch.waveSize',
      'dispatch.maxRounds',
      'dispatch.searchRadiusMetres',
      'dispatch.candidateLimit',
      'dispatch.scheduledLeadMinutes',
      'dispatch.onDemandTargetMinutes',
      'delivery.promise.onDemandMinutes',
      'delivery.serviceLevel.onDemandMinutes',
      'delivery.serviceLevel.onTimeTargetPercent',
      'delivery.scheduling.minLeadMinutes',
      'delivery.scheduling.maxDaysAhead',
      'delivery.scheduling.minWindowMinutes',
      'notifications.sms.templates.booked',
      'notifications.sms.templates.on_the_way',
      'notifications.sms.templates.delayed',
      'notifications.sms.templates.delivered',
      'notifications.sms.templates.failed',
      'notifications.sms.templates.arriving',
      'notifications.sms.arriving.enabled',
      'notifications.sms.arriving.radiusMetres',
      'areas.zz-coast.deliveryEnabled',
      'dispatch.mode',
      'dispatch.planner.cutOffMinutes',
      'dispatch.planner.maxStopsPerRoute',
      'dispatch.planner.serviceMinutesPerStop',
      'dispatch.planner.averageSpeedKmh',
      'dispatch.planner.roadFactor',
      'dispatch.planner.lockManualEdits',
      'dispatch.planner.roadLines',
      'dispatch.planner.roadLineTimeoutMs',
      'dispatch.planner.roadLineCacheSeconds',
      'payouts.earnings.vehicles.van.perDelivery',
      'payouts.earnings.vehicles.van.perKm',
      'payouts.earnings.coldChainBonus.ambient',
      'payouts.earnings.coldChainBonus.chilled',
      'payouts.earnings.coldChainBonus.frozen',
      'payouts.earnings.waiting.freeMinutes',
      'payouts.earnings.waiting.perMinute',
      'payouts.earnings.waiting.maxPaidMinutes',
      'integrity.signals.mock-location.mode',
      'integrity.signals.no-stop.score',
      'integrity.highScore',
      'integrity.retentionDays',
      'integrity.notDeliveredMinCount',
    ];
    for (const path of paths) {
      const spec = fieldOf(path);
      expect(spec, path).not.toBeNull();
      if (spec === null) continue;
      expect(t(spec.labelKey, { area: 'x' })).not.toContain('settings.');
      if (spec.helpKey !== undefined) {
        expect(t(spec.helpKey, { postcodes: 'x' })).not.toContain('settings.');
      }
      expect(t(`settings.unit.${spec.unit}`, { currency: 'AUD' })).not.toContain('settings.');
      expect(t(`settings.unit-error.${spec.unit}`)).not.toContain('settings.');
      for (const choice of spec.choices ?? []) {
        const id = spec.labelKey.slice('settings.field.'.length);
        expect(t(`settings.choice.${id}.${choice}`)).not.toContain('settings.');
      }
    }
    for (const section of SETTING_PAGES) {
      expect(t(`settings.hub.link.${section}`)).not.toContain('settings.');
      expect(t(`settings.hub.about.${section}`)).not.toContain('settings.');
    }
  });
});

describe('quote terms page (package 109)', () => {
  it('lays out the validity, then the estimated times, every field named', () => {
    const cards = cardsOf('quote-terms', [
      leaf('delivery.quoteTerms.validMinutes', 10),
      leaf('delivery.quoteTerms.pickupEtaMinutes', 15),
      leaf('delivery.quoteTerms.averageSpeedKmh', 30),
      leaf('delivery.quoteTerms.dropoffStopMinutes', 5),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['quote-validity', 'quote-eta']);
    expect(cards.flatMap((card) => card.fields)).toHaveLength(4);
    for (const card of cards) {
      expect(t(card.titleKey)).not.toContain('settings.');
      for (const spec of card.fields) {
        expect(t(spec.labelKey)).not.toContain('settings.');
        expect(t(spec.helpKey!)).not.toContain('settings.');
      }
    }
  });
});

describe('seller SLA page (handoff 101)', () => {
  it('lays out the ready signal, then the scorecard targets, every field named', () => {
    const cards = cardsOf('seller-sla', [
      leaf('delivery.sellers.sla.readyGating', 'shadow'),
      leaf('delivery.sellers.latePickupMinutes', 10),
      leaf('delivery.sellers.sla.defaultPrepMinutes', 0),
      leaf('delivery.sellers.sla.maxPrepMinutes', 120),
      leaf('delivery.sellers.sla.offerLeadMinutes', 8),
      leaf('delivery.sellers.sla.prepGraceMinutes', 5),
      leaf('delivery.sellers.sla.prepOnTimeTargetPercent', 90),
      leaf('delivery.sellers.sla.notReadyMaxPercent', 10),
      leaf('delivery.sellers.sla.waitTargetMinutes', 5),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['seller-ready', 'seller-targets']);
    expect(cards[0]!.fields[0]!.choices).toEqual(['off', 'shadow', 'on']);
    expect(cards.flatMap((card) => card.fields)).toHaveLength(9);
    for (const card of cards) {
      expect(t(card.titleKey)).not.toContain('settings.');
      for (const spec of card.fields) {
        expect(t(spec.labelKey)).not.toContain('settings.');
        expect(t(spec.helpKey!)).not.toContain('settings.');
      }
    }
    expect(t('settings.choice.seller-ready-gating.shadow')).toBe('Shadow (measure only)');
  });
});

describe('follow-up pages (planner, courier pay, dispatch mode, boundaries)', () => {
  it('lays out courier pay by vehicle, then cold chain and waiting', () => {
    const cards = cardsOf('courier-pay', [
      leaf('payouts.earnings.vehicles.car.perDelivery', 750),
      leaf('payouts.earnings.vehicles.car.perKm', 110),
      leaf('payouts.earnings.coldChainBonus.chilled', 150),
      leaf('payouts.earnings.waiting.perMinute', 30),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['pay-car', 'cold-bonus', 'waiting']);
    expect(t(cards[0]!.titleKey, cards[0]!.titleValues)).toBe('Pay with a car');
  });

  it('lays out the planner: cut-off, routes, the manual-edit lock and road lines (package 81)', () => {
    const cards = cardsOf('planner', [
      leaf('dispatch.planner.cutOffMinutes', 120),
      leaf('dispatch.planner.maxStopsPerRoute', 12),
      leaf('dispatch.planner.lockManualEdits', true),
      leaf('dispatch.planner.roadLines', true),
      leaf('dispatch.planner.roadLineTimeoutMs', 1500),
      leaf('dispatch.planner.roadLineCacheSeconds', 300),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['cut-off', 'routes', 'auto-plan', 'road-lines']);
    expect(cards[2]!.fields.map((spec) => spec.unit)).toEqual(['toggle']);
    expect(cards[3]!.fields.map((spec) => spec.unit)).toEqual(['toggle', 'count', 'seconds']);
    for (const card of cards) expect(t(card.titleKey)).not.toContain('settings.');
  });

  it('puts the dispatch mode first and offers its three choices', () => {
    const cards = cardsOf('dispatch-rules', [
      leaf('dispatch.mode', 'automatic'),
      leaf('dispatch.waveSize', 1),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['mode', 'offers']);
    expect(cards[0]!.fields[0]!.choices).toEqual(['automatic', 'assisted', 'manual']);
    expect(displayOf('choice', 'manual', 'AUD')).toBe('manual');
    expect(valueOf('choice', 'manual', 'AUD')).toBe('manual');
  });

  it('reads speeds and factors with two decimals', () => {
    expect(displayOf('kmh', 27.5, 'AUD')).toBe('27.5');
    expect(valueOf('kmh', '27.5', 'AUD')).toBe(27.5);
    expect(valueOf('factor', '1.35', 'AUD')).toBe(1.35);
    expect(valueOf('factor', '1.355', 'AUD')).toBeNull();
  });

  it('checks the delivery windows: in order, start before end, no overlap', () => {
    expect(windowsFrom([{ start: '09:00', end: '12:00' }, 'junk'])).toEqual([
      { start: '09:00', end: '12:00' },
    ]);
    expect(
      windowsValue([
        { start: '09:00', end: '12:00' },
        { start: '12:00', end: '15:00' },
      ]),
    ).toHaveLength(2);
    expect(windowsValue([{ start: '12:00', end: '09:00' }])).toBeUndefined();
    expect(
      windowsValue([
        { start: '09:00', end: '12:00' },
        { start: '11:00', end: '15:00' },
      ]),
    ).toBeUndefined();
    expect(windowsValue([])).toBeUndefined();
    expect(windowsValue([{ start: '9:00', end: '12:00' }])).toBeUndefined();
  });

  it('writes a boundary as rounded corners, none as null, and refuses 1 or 2 corners', () => {
    expect(cornerOf({ lat: -27.123456789, lng: 153.987654321 })).toEqual([153.987654, -27.123457]);
    expect(boundaryValue([])).toBeNull();
    expect(
      boundaryValue([
        [1, 1],
        [2, 2],
      ]),
    ).toBeUndefined();
    expect(
      boundaryValue([
        [0, 0],
        [1, 0],
        [1, 1],
      ]),
    ).toHaveLength(3);
    expect(cornersFrom([[1, 2], [3], 'x', [4, 5]])).toEqual([
      [1, 2],
      [4, 5],
    ]);
    expect(cornersFrom(null)).toEqual([]);
  });
});

describe('smart dispatch and pay boost pages', () => {
  it('lays out features and weights, and the boost as one card', () => {
    const cards = cardsOf('smart-dispatch', [
      leaf('dispatch.smart.scoring', 'shadow'),
      leaf('dispatch.smart.employeeDirect', 'off'),
      leaf('dispatch.smart.employeeLeadMinutes', 8),
      leaf('dispatch.smart.reliabilityMaxMinutes', 2),
      leaf('dispatch.smart.eta', { source: 'hybrid' }),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['smart-features', 'smart-weights']);
    expect(cards[0]!.fields.map((spec) => spec.choices)).toEqual([
      ['off', 'shadow', 'on'],
      ['off', 'shadow', 'on'],
    ]);
    expect(t('settings.choice.smart-scoring.shadow')).toBe('Shadow (compare only)');
    expect(t('settings.choice.dispatch-mode.assisted')).toContain('Assisted');
    const boost = cardsOf('dispatch-pay-boost', [
      leaf('dispatch.smart.payBoost.enabled', false),
      leaf('dispatch.smart.payBoost.capMinor', 500),
    ]);
    expect(boost.map((card) => card.id)).toEqual(['boost']);
    expect(boost[0]!.fields[1]!.unit).toBe('money');
  });

  it('lays out cash out now (package 97): switch, fee, limits and hours, every field named', () => {
    const paths: [string, unknown][] = [
      ['payouts.instant.state', 'off'],
      ['payouts.instant.feeFixed', 0],
      ['payouts.instant.feeBps', 150],
      ['payouts.instant.feeMinimum', 50],
      ['payouts.instant.minimum', 1000],
      ['payouts.instant.maximum', 50000],
      ['payouts.instant.dailyCap', 100000],
      ['payouts.instant.perDay', 3],
      ['payouts.instant.settleMinutes', 60],
      ['payouts.instant.hours.from', '06:00'],
      ['payouts.instant.hours.to', '22:00'],
    ];
    const cards = cardsOf(
      'payouts-instant',
      paths.map(([path, value]) => leaf(path, value)),
    );
    expect(cards.map((card) => card.id)).toEqual([
      'instant-switch',
      'instant-fee',
      'instant-limits',
      'instant-hours',
    ]);
    expect(cards.flatMap((card) => card.fields).map((spec) => spec.path)).toHaveLength(
      paths.length,
    );
    for (const card of cards) {
      expect(t(card.titleKey)).not.toContain('settings.');
      for (const spec of card.fields) {
        expect(t(spec.labelKey)).not.toContain('settings.');
        expect(t(spec.helpKey!)).not.toContain('settings.');
      }
    }
    expect(cards[0]!.fields[0]!.choices).toEqual(['off', 'shadow', 'on']);
    expect(t('settings.hub.about.payouts-instant')).toContain('second admin');
  });

  it('gives the cold-chain limit its own page: no cards, the cold-chain editor only', () => {
    expect(SETTING_PAGES).toContain('cold-chain-dispatch');
    expect(cardsOf('cold-chain-dispatch', [leaf('dispatch.smart.coldChain', {})])).toEqual([]);
    expect(t('settings.hub.link.cold-chain-dispatch')).toBe('Cold chain dispatch');
    expect(t('settings.hub.about.cold-chain-dispatch')).toContain('second admin');
    expect(t('errors.dispatch.courier-employment-changed')).toContain('employment');
  });

  it('names every field, card and help of both pages', () => {
    for (const section of ['smart-dispatch', 'dispatch-pay-boost'] as const) {
      const paths = [
        'dispatch.smart.scoring',
        'dispatch.smart.employeeDirect',
        'dispatch.smart.employeeLeadMinutes',
        'dispatch.smart.idleMinutesPerHour',
        'dispatch.smart.idleMaxMinutes',
        'dispatch.smart.fairnessMinutesPerDelivery',
        'dispatch.smart.fairnessMaxMinutes',
        'dispatch.smart.reliabilityMaxMinutes',
        'dispatch.smart.payBoost.enabled',
        'dispatch.smart.payBoost.fromRound',
        'dispatch.smart.payBoost.percent',
        'dispatch.smart.payBoost.capMinor',
      ];
      for (const card of cardsOf(
        section,
        paths.map((path) => leaf(path, 1)),
      )) {
        expect(t(card.titleKey, card.titleValues)).not.toContain('settings.');
        for (const spec of card.fields) {
          expect(t(spec.labelKey)).not.toContain('settings.');
          expect(t(spec.helpKey as string)).not.toContain('settings.');
        }
      }
    }
  });
});

describe('operating hours', () => {
  it('reads null as always open and writes it back as null', () => {
    const state = hoursFrom(null);
    expect(state.alwaysOpen).toBe(true);
    expect(hoursValue(state)).toBeNull();
  });

  it('keeps closed days and dates, and refuses a day that closes before it opens', () => {
    const value = {
      week: {
        mon: { open: '07:00', close: '21:00' },
        tue: { open: '07:00', close: '21:00' },
        wed: { open: '07:00', close: '21:00' },
        thu: { open: '07:00', close: '21:00' },
        fri: { open: '07:00', close: '21:00' },
        sat: { open: '08:00', close: '18:00' },
        sun: null,
      },
      closedDates: [{ date: '2026-12-25', label: 'Christmas Day' }],
    };
    expect(hoursValue(hoursFrom(value))).toEqual(value);
    const state = hoursFrom(value);
    const broken = {
      ...state,
      week: { ...state.week, mon: { closed: false, open: '21:00', close: '07:00' } },
    };
    expect(hoursValue(broken)).toBeUndefined();
    const unnamed = { ...state, closedDates: [{ date: '2026-12-26', label: ' ' }] };
    expect(hoursValue(unnamed)).toBeUndefined();
  });
});

describe('when', () => {
  it('gives tomorrow at midnight in the Market zone', () => {
    // 13:30 UTC on 31 Dec is already 1 Jan in Auckland (UTC+13) and still 31 Dec in Brisbane.
    const now = new Date('2026-12-31T13:30:00Z');
    expect(tomorrowIn('Pacific/Auckland', now)).toBe('2027-01-02T00:00');
    expect(tomorrowIn('Australia/Brisbane', now)).toBe('2027-01-01T00:00');
  });
});

describe('settings menu', () => {
  it('shows the package 69 pages with the view key and marks them view only without a manage key', () => {
    const groups = visibleSettings(['settings.market.view', 'settings.dispatch.manage']);
    const links = groups.flatMap((group) => group.links);
    expect(links.map((item) => item.link.id)).toEqual(SETTING_PAGES);
    expect(links.filter((item) => !item.viewOnly).map((item) => item.link.id)).toEqual([
      'dispatch-rules',
      'smart-dispatch',
      'eta-watch',
      'cold-chain-dispatch',
      'scheduling',
      'service-level',
      'planner',
      'weather',
      'forecasting',
    ]);
    expect(visibleSettings([])).toEqual([]);
  });

  it('names every group and link', () => {
    for (const group of settingsGroups) {
      expect(t(group.labelKey)).not.toContain('settings.');
      for (const link of group.links) expect(t(link.labelKey)).not.toContain('settings.');
    }
  });
});

describe('parcel scanning (package 93)', () => {
  it('lays out the checks and the labels; the overrides have their own editor', () => {
    const cards = cardsOf('scanning', [
      leaf('delivery.scanning.pickup', 'optional'),
      leaf('delivery.scanning.dropoff', 'required'),
      leaf('delivery.scanning.allowManualEntry', true),
      leaf('delivery.scanning.labelFormat', 'code128'),
      leaf('delivery.scanning.maxParcels', 10),
      leaf('delivery.scanning.pointRetentionDays', 7),
      leaf('delivery.scanning.areas', {}),
      leaf('delivery.scanning.merchants', {}),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['scan-checks', 'scan-labels']);
    expect(cards.flatMap((card) => card.fields).map((spec) => spec.unit)).toEqual([
      'choice',
      'choice',
      'toggle',
      'days',
      'choice',
      'count',
    ]);
    for (const card of cards) {
      expect(t(card.titleKey)).not.toContain('settings.');
      for (const spec of card.fields) {
        expect(t(spec.helpKey as string)).not.toContain('settings.');
        for (const choice of spec.choices ?? []) {
          const id = spec.labelKey.slice('settings.field.'.length);
          expect(t(`settings.choice.${id}.${choice}`)).not.toContain('settings.');
        }
      }
    }
  });

  it('sends only the overrides that say something, keys in one order', () => {
    const rows = overridesFrom({ b: { dropoff: 'off', pickup: 'required' }, a: {} });
    expect(JSON.stringify(overridesValue(rows))).toBe(
      '{"b":{"pickup":"required","dropoff":"off"}}',
    );
    expect(overridesFrom(undefined)).toEqual({});
  });
});

describe('courier safety settings (package 91)', () => {
  const paths = [
    'safety.emergency.enabled',
    'safety.emergency.heartbeatSeconds',
    'safety.emergency.onCallEmails',
    'safety.checkIn.state',
    'safety.checkIn.nightStart',
    'safety.checkIn.nightEnd',
    'safety.checkIn.intervalMinutes',
    'safety.checkIn.graceMinutes',
    'safety.checkIn.flaggedPlaces',
    'safety.reports.enabled',
    'safety.reports.avoidDays',
    'safety.reports.avoidRadiusMetres',
    'safety.reports.avoidMode',
    'safety.reports.flagDays',
    'safety.reports.flagRadiusMetres',
    'safety.zones.enabled',
    'safety.zones.maxHours',
    'safety.zones.noticeRadiusMetres',
    'safety.longStop.state',
    'safety.longStop.stillMinutes',
    'safety.longStop.stillRadiusMetres',
    'safety.longStop.stopRadiusMetres',
    'safety.longStop.answerMinutes',
    'safety.nightDrop.enabled',
    'safety.positionRetentionHours',
  ];

  it('lays out every safety leaf once, with a label and a help text', () => {
    const cards = cardsOf(
      'safety',
      paths.map((path) => leaf(path, 1)),
    );
    const fields = cards.flatMap((card) => card.fields);
    expect(fields.map((spec) => spec.path).sort()).toEqual([...paths].sort());
    for (const card of cards) expect(t(card.titleKey)).not.toContain('settings.');
    for (const spec of fields) {
      expect(t(spec.labelKey)).not.toContain('settings.');
      expect(t(spec.helpKey ?? '')).not.toContain('settings.');
      expect(t(`settings.unit.${spec.unit}`, { currency: 'AUD' })).not.toContain('settings.');
      expect(t(`settings.unit-error.${spec.unit}`)).not.toContain('settings.');
      for (const choice of spec.choices ?? []) {
        const id = spec.labelKey.slice('settings.field.'.length);
        expect(t(`settings.choice.${id}.${choice}`)).not.toContain('settings.');
      }
    }
  });

  it('adds the night drop-off reminder to the recipient messages', () => {
    const cards = cardsOf('recipient-texts', [leaf('safety.nightDrop.text', 'Leave a light on.')]);
    expect(cards.map((card) => card.id)).toEqual(['sms-night-drop']);
  });

  it('reads a list of email addresses and a clock time', () => {
    expect(displayOf('emails', ['a@example.com', 'b@example.com'], 'AUD')).toBe(
      'a@example.com, b@example.com',
    );
    expect(valueOf('emails', ' a@example.com,\n b@example.com ', 'NZD')).toEqual([
      'a@example.com',
      'b@example.com',
    ]);
    expect(valueOf('emails', '', 'AUD')).toEqual([]);
    expect(valueOf('emails', 'not-an-address', 'AUD')).toBeNull();
    expect(valueOf('time', '20:30', 'AUD')).toBe('20:30');
    expect(valueOf('time', '24:00', 'AUD')).toBeNull();
    expect(valueOf('hours', '12', 'AUD')).toBe(12);
  });
});

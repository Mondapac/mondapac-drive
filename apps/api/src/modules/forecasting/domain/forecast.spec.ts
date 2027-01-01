import { Temporal } from '@mondapac-drive/shared-kernel';
import { forecastingMarkets } from '../../../../test/support/forecasting-markets';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import {
  bookedPerSlot,
  clockOf,
  forecastArea,
  gapBlocks,
  instantOf,
  planDay,
  quarterOf,
  suggestedCouriers,
  weeksOfData,
  type DemandCount,
  type ForecastSettings,
  type SlotPlan,
} from './forecast';

const PlainDate = Temporal.PlainDate;

/** A Monday, so weekdays are easy to read. */
const TODAY = PlainDate.from('2027-03-01');

/** `count` bookings at `HH:MM` on each of the days. */
function bookings(dates: readonly string[], clock: string, count: number): DemandCount[] {
  const [hours, minutes] = clock.split(':').map(Number);
  const quarter = ((hours ?? 0) * 60 + (minutes ?? 0)) / 15;
  return dates.map((date) => ({ date, quarter, count }));
}

/** The same weekday `weeks` weeks before `date`, for k = 1..weeks. */
const sameWeekday = (date: Temporal.PlainDate, weeks: number) =>
  Array.from({ length: weeks }, (_, index) => date.subtract({ weeks: index + 1 }).toString());

describe.each(TEST_MARKET_IDS)('the demand forecast in market %s', (marketId) => {
  const market = forecastingMarkets.settings(marketId);
  // Plain numbers for the arithmetic; the Market's own slot size and events where they matter.
  const settings: ForecastSettings = {
    ...market,
    slotMinutes: 30,
    historyWeeks: 8,
    minHistoryWeeks: 3,
    recencyPercent: 100,
    deliveriesPerCourierHour: 2,
    bufferPercent: 0,
    minCouriers: 1,
    horizonDays: 7,
    events: [],
  };
  const slotAt = (clock: string) => {
    const [hours, minutes] = clock.split(':').map(Number);
    return ((hours ?? 0) * 60 + (minutes ?? 0)) / settings.slotMinutes;
  };

  it('reads its settings from the Market file', () => {
    expect(['off', 'shadow', 'on']).toContain(market.state);
    expect([15, 30, 60]).toContain(market.slotMinutes);
    expect(market.minHistoryWeeks).toBeLessThanOrEqual(market.historyWeeks);
  });

  it('expects the mean of the same weekday and slot over the weeks of data', () => {
    const mondays = sameWeekday(TODAY, 4);
    const history = [
      ...bookings(mondays.slice(0, 2), '12:00', 4),
      ...bookings(mondays.slice(2), '12:00', 2),
      // Another weekday at noon does not count for Monday.
      ...bookings(['2027-02-23'], '12:00', 40),
    ];
    const forecast = forecastArea({
      today: TODAY,
      firstDemandDate: PlainDate.from(mondays.at(-1) ?? ''),
      history,
      settings,
    });
    expect(forecast.method).toBe('seasonal');
    expect(forecast.weeksOfData).toBe(4);
    expect(forecast.days).toHaveLength(7);
    const monday = forecast.days[0];
    expect(monday?.date).toBe('2027-03-01');
    expect(monday?.slots[slotAt('12:00')]?.expected).toBe(3);
    expect(monday?.slots[slotAt('12:30')]?.expected).toBe(0);
    // Tuesday reads Tuesdays: one week of 40 among four.
    expect(forecast.days[1]?.slots[slotAt('12:00')]?.expected).toBe(10);
  });

  it('weights recent weeks more when recencyPercent is below 100', () => {
    const mondays = sameWeekday(TODAY, 3);
    const history = [
      ...bookings(mondays.slice(0, 1), '09:00', 10),
      ...bookings(mondays.slice(1), '09:00', 0),
    ];
    const forecast = forecastArea({
      today: TODAY,
      firstDemandDate: PlainDate.from(mondays.at(-1) ?? ''),
      history,
      settings: { ...settings, recencyPercent: 50 },
    });
    // Weights 1, 0.5, 0.25: 10 / 1.75.
    expect(forecast.days[0]?.slots[slotAt('09:00')]?.expected).toBe(5.7);
  });

  it('adds up quarters into slots of the Market size', () => {
    const history: DemandCount[] = sameWeekday(TODAY, 3).flatMap((date) => [
      { date, quarter: 48, count: 1 },
      { date, quarter: 49, count: 1 },
      { date, quarter: 50, count: 1 },
      { date, quarter: 51, count: 1 },
    ]);
    const first = TODAY.subtract({ weeks: 3 });
    for (const slotMinutes of [15, 30, 60]) {
      const forecast = forecastArea({
        today: TODAY,
        firstDemandDate: first,
        history,
        settings: { ...settings, slotMinutes },
      });
      const day = forecast.days[0];
      expect(day?.slots).toHaveLength(1440 / slotMinutes);
      const noon = day?.slots.find((slot) => slot.startMinute === 720);
      expect(noon?.expected).toBe(slotMinutes / 15);
    }
  });

  it('falls back to the simple baseline when data is thin', () => {
    // Ten days of data: one week, fewer than minHistoryWeeks (3).
    const days = Array.from({ length: 10 }, (_, index) =>
      TODAY.subtract({ days: index + 1 }).toString(),
    );
    const forecast = forecastArea({
      today: TODAY,
      firstDemandDate: PlainDate.from(days.at(-1) ?? ''),
      history: bookings(days.slice(0, 5), '18:00', 2),
      settings,
    });
    expect(forecast.method).toBe('baseline');
    expect(forecast.weeksOfData).toBe(1);
    // 5 days of 2 over 10 days: 1 a day, every weekday alike.
    for (const day of forecast.days) expect(day.slots[slotAt('18:00')]?.expected).toBe(1);
  });

  it('expects nothing without data', () => {
    const forecast = forecastArea({ today: TODAY, firstDemandDate: null, history: [], settings });
    expect(forecast.method).toBe('none');
    expect(forecast.days.every((day) => day.slots.every((slot) => slot.expected === 0))).toBe(true);
  });

  it('scales a promotion day and reads a past promotion as a usual day', () => {
    const mondays = sameWeekday(TODAY, 3);
    const history = [
      // The latest Monday was a promotion at 200 percent: 8 bookings is a usual 4.
      ...bookings(mondays.slice(0, 1), '12:00', 8),
      ...bookings(mondays.slice(1), '12:00', 4),
    ];
    const events = [
      { date: mondays[0] ?? '', label: 'Past promotion', percent: 200 },
      { date: TODAY.add({ days: 7 }).toString(), label: 'Next promotion', percent: 150 },
      { date: TODAY.toString(), label: 'Closed', percent: 0 },
    ];
    const forecast = forecastArea({
      today: TODAY,
      firstDemandDate: PlainDate.from(mondays.at(-1) ?? ''),
      history,
      settings: { ...settings, horizonDays: 8, events },
    });
    expect(forecast.days[0]?.event?.label).toBe('Closed');
    expect(forecast.days[0]?.slots[slotAt('12:00')]?.expected).toBe(0);
    expect(forecast.days[7]?.event?.percent).toBe(150);
    expect(forecast.days[7]?.slots[slotAt('12:00')]?.expected).toBe(6);
  });

  it('uses the Market events of the file', () => {
    for (const event of market.events) {
      expect(event.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(event.percent).toBeGreaterThanOrEqual(0);
    }
  });

  it('counts whole weeks of data, capped at historyWeeks', () => {
    expect(weeksOfData(TODAY, null, 8)).toBe(0);
    expect(weeksOfData(TODAY, TODAY.subtract({ days: 6 }), 8)).toBe(0);
    expect(weeksOfData(TODAY, TODAY.subtract({ days: 14 }), 8)).toBe(2);
    expect(weeksOfData(TODAY, TODAY.subtract({ days: 400 }), 8)).toBe(8);
  });

  it('suggests couriers from bookings per hour, buffer and minimum', () => {
    expect(suggestedCouriers(0, settings)).toBe(0);
    // 1 booking in 30 minutes = 2 an hour = 1 courier at 2 an hour.
    expect(suggestedCouriers(1, settings)).toBe(1);
    expect(suggestedCouriers(3, settings)).toBe(3);
    expect(suggestedCouriers(0.2, { ...settings, minCouriers: 2 })).toBe(2);
    // 2 an hour with a 50 percent buffer: 1.5, rounded up.
    expect(suggestedCouriers(1, { ...settings, bufferPercent: 50 })).toBe(2);
    expect(suggestedCouriers(1, market)).toBeGreaterThanOrEqual(market.minCouriers);
  });

  it('counts the couriers on duty for any part of a slot', () => {
    const booked = bookedPerSlot(
      '2027-03-01',
      [
        { date: '2027-03-01', startMinute: 600, minutes: 120, couriers: 1 },
        { date: '2027-03-01', startMinute: 615, minutes: 60, couriers: 2 },
        { date: '2027-03-02', startMinute: 600, minutes: 120, couriers: 5 },
      ],
      30,
    );
    expect(booked[19]).toBe(0);
    expect(booked[20]).toBe(3);
    expect(booked[22]).toBe(3);
    expect(booked[23]).toBe(1);
    expect(booked[24]).toBe(0);
  });

  it('plans a day: suggested less booked, and gap runs as open shifts', () => {
    const slots = Array.from({ length: 48 }, (_, index) => ({
      startMinute: index * 30,
      expected: index >= 22 && index < 26 ? 4 : 0,
    }));
    const plan = planDay(
      { date: '2027-03-01', event: null, slots },
      [{ date: '2027-03-01', startMinute: 660, minutes: 60, couriers: 2 }],
      settings,
    );
    expect(plan.slots[22]).toMatchObject({ suggested: 4, booked: 2, gap: 2 });
    expect(plan.slots[24]).toMatchObject({ suggested: 4, booked: 0, gap: 4 });
    // Two couriers for the whole gap, two more for the peak only (stretched to two hours).
    expect(plan.gaps).toEqual([
      { date: '2027-03-01', startMinute: 660, minutes: 120, wanted: 2 },
      { date: '2027-03-01', startMinute: 720, minutes: 120, wanted: 2 },
    ]);
  });

  it('keeps today’s gaps to shifts that have not started', () => {
    const slots = Array.from({ length: 48 }, (_, index) => ({
      startMinute: index * 30,
      expected: index >= 20 && index < 26 ? 4 : 0,
    }));
    const plan = planDay({ date: '2027-03-01', event: null, slots }, [], settings, 11 * 60 + 5);
    expect(plan.slots[20]).toMatchObject({ gap: 4 });
    expect(plan.gaps.every((gap) => gap.startMinute >= 665)).toBe(true);
    expect(plan.gaps.map((gap) => gap.startMinute)).toEqual([690]);
  });

  it('stretches a short gap to the shortest open shift within the day', () => {
    const slot = (index: number, gap: number): SlotPlan => ({
      startMinute: index * 30,
      expected: gap,
      suggested: gap,
      booked: 0,
      gap,
    });
    const late = Array.from({ length: 48 }, (_, index) => slot(index, index === 47 ? 1 : 0));
    expect(gapBlocks('2027-03-01', late, settings)).toEqual([
      { date: '2027-03-01', startMinute: 1320, minutes: 120, wanted: 1 },
    ]);
    const allDay = Array.from({ length: 48 }, (_, index) => slot(index, 1));
    const blocks = gapBlocks('2027-03-01', allDay, settings);
    expect(blocks.map((block) => [block.startMinute, block.minutes])).toEqual([
      [0, 720],
      [720, 720],
    ]);
  });

  it('places bookings in the Market’s local quarter hours', () => {
    const timeZone = forecastingMarkets.timeZone(marketId);
    const at = instantOf('2027-03-01', 12 * 60 + 20, timeZone);
    expect(quarterOf(at, timeZone)).toEqual({ date: '2027-03-01', quarter: 49 });
    expect(clockOf(1335)).toBe('22:15');
  });
});

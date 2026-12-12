import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  asDeclared,
  eligibleApplicant,
  fleetRules,
  nextId,
  T0,
  TEST_SERVICE_AREAS,
} from '../../../../test/support/fleet-markets';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { approveCourier, deactivateVehicle, suspendCourier, type CourierState } from './courier';
import {
  checkRemovable,
  copyWeek,
  coverageOf,
  expectedBookings,
  formatClock,
  isWeekPast,
  localDemand,
  localToday,
  mondayOf,
  overlapsHour,
  parseClock,
  parseDate,
  parseWeek,
  planShift,
  publishedShiftOf,
  shiftStartInstant,
  weekDays,
  type PlanContext,
  type PlannedShiftState,
} from './shift-plan';

const code = (code: string) => expect.objectContaining({ code }) as Error;
const PlainDate = Temporal.PlainDate;
const ids = { next: () => nextId<'PlannedShift'>() };

describe.each(TEST_MARKET_IDS)('shift plans in market %s', (marketId) => {
  const rules = fleetRules.get(marketId);
  const timeZone = fleetRules.timeZone(marketId);
  const area = TEST_SERVICE_AREAS[marketId]!;
  // A Monday in the Market's local time, with the plan context of its Tuesday.
  const WEEK = PlainDate.from('2026-12-14');
  const context = (today = PlainDate.from('2026-12-12')): PlanContext => ({
    today,
    hasServiceArea: (candidate) => fleetRules.hasServiceArea(marketId, candidate),
  });

  function employee(): { courier: CourierState; vehicleId: ReturnType<typeof nextId<'Vehicle'>> } {
    const { courier, vehicleId } = eligibleApplicant({ marketId, employmentType: 'employee' });
    return { courier: approveCourier(courier, asDeclared(courier), rules, T0).courier, vehicleId };
  }

  const input = (overrides = {}) => ({
    date: '2026-12-15',
    startMinute: 8 * 60,
    minutes: 240,
    serviceAreaCode: area,
    vehicleId: null,
    ...overrides,
  });

  describe('the rules of a shift', () => {
    it('plans an active employee on a future day, version 1, and replaces it as version 2', () => {
      const { courier, vehicleId } = employee();
      const first = planShift(courier, input({ vehicleId }), context(), ids);
      expect(first).toMatchObject({
        courierId: courier.id,
        date: '2026-12-15',
        startMinute: 480,
        minutes: 240,
        serviceAreaCode: area,
        vehicleId,
        version: 1,
      });

      const replaced = planShift(courier, input({ minutes: 480 }), context(), ids, first);
      expect(replaced).toMatchObject({ id: first.id, minutes: 480, vehicleId: null, version: 2 });
    });

    it('allows today (the Market day has not ended) and refuses a past day', () => {
      const { courier } = employee();
      const today = PlainDate.from('2026-12-15');
      expect(planShift(courier, input(), context(today), ids).date).toBe('2026-12-15');
      expect(() => planShift(courier, input(), context(today.add({ days: 1 })), ids)).toThrow(
        code('fleet.shift-plan.past'),
      );
    });

    it('plans at most 56 days ahead, in a shift and in a copy', () => {
      const { courier } = employee();
      const today = PlainDate.from('2026-12-15').subtract({ days: 56 });
      expect(planShift(courier, input(), context(today), ids).date).toBe('2026-12-15');
      expect(() => planShift(courier, input(), context(today.subtract({ days: 1 })), ids)).toThrow(
        code('fleet.shift-plan.date-invalid'),
      );
    });

    it.each([
      ['not a multiple of 15', { minutes: 100 }],
      ['under an hour', { minutes: 45 }],
      ['over 12 hours', { minutes: 735 }],
      ['ending after 24:00', { startMinute: 20 * 60, minutes: 300 }],
      ['starting off the 15-minute grid', { startMinute: 8 * 60 + 5 }],
      ['starting before midnight', { startMinute: -15 }],
    ])('refuses a shift %s', (_name, overrides) => {
      const { courier } = employee();
      expect(() => planShift(courier, input(overrides), context(), ids)).toThrow(
        code('fleet.shift-plan.time-invalid'),
      );
    });

    it('ends exactly at 24:00 and lasts exactly 12 hours at most', () => {
      const { courier } = employee();
      expect(
        planShift(courier, input({ startMinute: 20 * 60, minutes: 240 }), context(), ids).minutes,
      ).toBe(240);
      expect(
        planShift(courier, input({ startMinute: 0, minutes: 720 }), context(), ids).minutes,
      ).toBe(720);
    });

    it('refuses a contractor, a courier who is not active, an unknown area and a foreign vehicle', () => {
      const contractor = eligibleApplicant({ marketId, employmentType: 'contractor' }).courier;
      const active = approveCourier(contractor, asDeclared(contractor), rules, T0).courier;
      expect(() => planShift(active, input(), context(), ids)).toThrow(
        code('fleet.shift-plan.not-employed'),
      );

      const { courier } = employee();
      const suspended = suspendCourier(courier, 'other', T0).courier;
      expect(() => planShift(suspended, input(), context(), ids)).toThrow(
        code('fleet.courier.not-active'),
      );
      expect(() =>
        planShift(courier, input({ serviceAreaCode: 'nowhere' }), context(), ids),
      ).toThrow(code('fleet.service-area.unknown'));
      expect(() =>
        planShift(courier, input({ vehicleId: nextId<'Vehicle'>() }), context(), ids),
      ).toThrow(code('fleet.vehicle.not-found'));
    });

    it('refuses a vehicle that is no longer active', () => {
      const { courier, vehicleId } = employee();
      const off = deactivateVehicle(courier, vehicleId).courier;
      expect(() => planShift(off, input({ vehicleId }), context(), ids)).toThrow(
        code('fleet.vehicle.not-found'),
      );
    });

    it('removes only a shift whose day is not past', () => {
      const { courier } = employee();
      const shift = planShift(courier, input(), context(), ids);
      expect(() => checkRemovable(shift, PlainDate.from('2026-12-15'))).not.toThrow();
      expect(() => checkRemovable(shift, PlainDate.from('2026-12-16'))).toThrow(
        code('fleet.shift-plan.past'),
      );
    });
  });

  describe('copying a week', () => {
    const from = WEEK;
    const to = WEEK.add({ weeks: 1 });

    function shiftOf(courier: CourierState, date: string, vehicleId = null): PlannedShiftState {
      return planShift(courier, input({ date, vehicleId }), context(), ids);
    }

    it('copies each shift seven days on, keeping times and area, with new ids', () => {
      const { courier } = employee();
      const source = [shiftOf(courier, '2026-12-15'), shiftOf(courier, '2026-12-17')];
      const copied = copyWeek(
        source,
        from,
        to,
        new Map([[courier.id, courier]]),
        new Set(),
        context(),
        ids,
      );

      expect(copied.skipped).toBe(0);
      expect(copied.shifts.map((shift) => shift.date)).toEqual(['2026-12-22', '2026-12-24']);
      expect(copied.shifts[0]).toMatchObject({
        startMinute: 480,
        minutes: 240,
        serviceAreaCode: area,
      });
      expect(copied.shifts[0]!.id).not.toBe(source[0]!.id);
    });

    it('skips taken courier-days, past days, couriers no longer active employees and unknown areas', () => {
      const { courier } = employee();
      const gone = suspendCourier(employee().courier, 'other', T0).courier;
      const goneShift: PlannedShiftState = {
        ...shiftOf(courier, '2026-12-16'),
        courierId: gone.id,
      };
      const source = [
        shiftOf(courier, '2026-12-15'),
        shiftOf(courier, '2026-12-16'),
        goneShift,
        { ...shiftOf(courier, '2026-12-17'), serviceAreaCode: 'nowhere' },
        shiftOf(courier, '2026-12-18'),
      ];
      const couriers = new Map([
        [courier.id, courier],
        [gone.id, gone],
      ]);
      const copied = copyWeek(
        source,
        from,
        to,
        couriers,
        new Set([`${courier.id}|2026-12-23`]),
        context(PlainDate.from('2026-12-24')),
        ids,
      );

      // Only the Friday 2026-12-25 lands: the 22nd is past, the 23rd taken, the others skipped.
      expect(copied.shifts.map((shift) => shift.date)).toEqual(['2026-12-25']);
      expect(copied.skipped).toBe(4);
    });

    it('drops a vehicle that is no longer active', () => {
      const { courier, vehicleId } = employee();
      const source = [shiftOf(courier, '2026-12-15', vehicleId as never)];
      const off = deactivateVehicle(courier, vehicleId).courier;
      const copied = copyWeek(
        source,
        from,
        to,
        new Map([[off.id, off]]),
        new Set(),
        context(),
        ids,
      );
      expect(copied.shifts[0]!.vehicleId).toBeNull();
    });

    it('refuses to copy a week onto itself', () => {
      expect(() => copyWeek([], from, from, new Map(), new Set(), context(), ids)).toThrow(
        code('fleet.shift-plan.week-invalid'),
      );
    });
  });

  describe('coverage against expected demand', () => {
    /** The UTC hour that starts at this local date and hour of the Market. */
    const hourAt = (date: string, hour: number) =>
      PlainDate.from(date).toPlainDateTime({ hour }).toZonedDateTime(timeZone).toInstant();

    it('counts a shift in every hour it overlaps', () => {
      const shift = { startMinute: 6 * 60 + 30, minutes: 120 };
      const hours = Array.from({ length: 24 }, (_, hour) => hour).filter((hour) =>
        overlapsHour(shift, hour),
      );
      expect(hours).toEqual([6, 7, 8]);
      expect(overlapsHour({ startMinute: 0, minutes: 60 }, 1)).toBe(false);
      expect(overlapsHour({ startMinute: 1380, minutes: 60 }, 23)).toBe(true);
    });

    it('means the same weekday and hour over the 4 weeks before, to one decimal', () => {
      const monday = PlainDate.from('2026-12-14');
      const rows = [
        { hourStart: hourAt('2026-12-07', 9), bookings: 3 },
        { hourStart: hourAt('2026-11-30', 9), bookings: 2 },
        { hourStart: hourAt('2026-11-23', 9), bookings: 2 },
        // Five weeks back (2026-11-09) and another weekday: not counted.
        { hourStart: hourAt('2026-11-09', 9), bookings: 40 },
        { hourStart: hourAt('2026-12-08', 9), bookings: 40 },
      ];
      const demand = localDemand(rows, timeZone);

      expect(expectedBookings(demand, monday, 9)).toBe(1.8);
      expect(expectedBookings(demand, monday, 10)).toBe(0);
      expect(expectedBookings(demand, monday.add({ days: 1 }), 9)).toBe(10);
    });

    it('lists planned couriers and expected bookings for each of 24 hours of 7 days', () => {
      const { courier } = employee();
      const shift = planShift(
        courier,
        input({ date: '2026-12-15', startMinute: 540, minutes: 120 }),
        context(),
        ids,
      );
      const demand = localDemand([{ hourStart: hourAt('2026-12-08', 9), bookings: 4 }], timeZone);
      const coverage = coverageOf(weekDays(WEEK), [shift], demand);

      expect(coverage).toHaveLength(7);
      expect(coverage.map((day) => day.date)[0]).toBe('2026-12-14');
      const tuesday = coverage[1]!;
      expect(tuesday.hours).toHaveLength(24);
      expect(tuesday.hours[9]).toEqual({ hour: 9, planned: 1, expected: 1 });
      expect(tuesday.hours[10]).toEqual({ hour: 10, planned: 1, expected: 0 });
      expect(tuesday.hours[11]).toEqual({ hour: 11, planned: 0, expected: 0 });
      expect(coverage[0]!.hours.every((hour) => hour.planned === 0)).toBe(true);
    });
  });

  it('reads local dates from the Market zone, never from UTC', () => {
    // 15:30 UTC on the 14th is already the 15th (or later) in both fixture zones east of UTC.
    const now = Temporal.Instant.from('2026-12-14T15:30:00Z');
    expect(localToday(now, timeZone).toString()).toBe(
      now.toZonedDateTimeISO(timeZone).toPlainDate().toString(),
    );
    expect(localToday(now, timeZone).toString()).not.toBe('2026-12-14');
  });

  it('turns a shift into the instant it starts in the Market zone', () => {
    const start = shiftStartInstant({ date: '2026-12-15', startMinute: 8 * 60 + 15 }, timeZone);
    const local = start.toZonedDateTimeISO(timeZone);
    expect([local.toPlainDate().toString(), local.hour, local.minute]).toEqual([
      '2026-12-15',
      8,
      15,
    ]);
  });
});

describe('dates and weeks', () => {
  it('names a week by its Monday only', () => {
    expect(parseWeek('2026-12-14').toString()).toBe('2026-12-14');
    for (const text of ['2026-12-15', '2026-12-13', '2026-12-32', '14/12/2026', '', '2026-1-5']) {
      expect(() => parseWeek(text)).toThrow(code('fleet.shift-plan.week-invalid'));
    }
  });

  it('finds the Monday of any day and the seven days of a week', () => {
    expect(mondayOf(PlainDate.from('2026-12-20')).toString()).toBe('2026-12-14');
    expect(mondayOf(PlainDate.from('2026-12-14')).toString()).toBe('2026-12-14');
    expect(weekDays(PlainDate.from('2026-12-14')).map((day) => day.toString())).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
  });

  it('a week is past once its Sunday has gone', () => {
    const week = PlainDate.from('2026-12-14');
    expect(isWeekPast(week, PlainDate.from('2026-12-20'))).toBe(false);
    expect(isWeekPast(week, PlainDate.from('2026-12-21'))).toBe(true);
  });

  it('reads and writes HH:MM in 15-minute steps', () => {
    expect(parseClock('00:00')).toBe(0);
    expect(parseClock('23:45')).toBe(23 * 60 + 45);
    expect(formatClock(8 * 60 + 15)).toBe('08:15');
    for (const text of ['08:10', '24:00', '8:00', '08:60', '']) {
      expect(() => parseClock(text)).toThrow(code('fleet.shift-plan.time-invalid'));
    }
    expect(() => parseDate('2026-02-30')).toThrow(code('fleet.shift-plan.date-invalid'));
  });

  it('publishes ids, times and areas only', () => {
    const published = publishedShiftOf({
      id: nextId<'PlannedShift'>(),
      courierId: nextId<'Courier'>(),
      date: '2026-12-15',
      startMinute: 495,
      minutes: 120,
      serviceAreaCode: 'zone',
      vehicleId: null,
      version: 3,
    });
    expect(Object.keys(published).sort()).toEqual([
      'courierId',
      'date',
      'id',
      'minutes',
      'serviceAreaCode',
      'start',
      'vehicleId',
    ]);
    expect(published.start).toBe('08:15');
  });
});

describe('expected demand across a change of clocks (Pacific/Auckland, the ZZ zone)', () => {
  const zone = 'Pacific/Auckland';

  it('buckets each UTC hour by its local date and hour, summing a repeated hour', () => {
    // NZDT ends on Sunday 2026-04-05 at 03:00: the local hour 02:00 happens twice.
    const rows = [
      { hourStart: Temporal.Instant.from('2026-04-04T12:00:00Z'), bookings: 1 }, // 01:00 NZDT
      { hourStart: Temporal.Instant.from('2026-04-04T13:00:00Z'), bookings: 2 }, // 02:00 NZDT
      { hourStart: Temporal.Instant.from('2026-04-04T14:00:00Z'), bookings: 4 }, // 02:00 NZST
      { hourStart: Temporal.Instant.from('2026-04-04T15:00:00Z'), bookings: 8 }, // 03:00 NZST
    ];
    const demand = localDemand(rows, zone);

    expect(demand.get('2026-04-05|1')).toBe(1);
    expect(demand.get('2026-04-05|2')).toBe(6);
    expect(demand.get('2026-04-05|3')).toBe(8);
  });

  it('has no booking in the hour that clocks skip', () => {
    // NZDT starts on Sunday 2026-09-27 at 02:00: local 02:00 does not exist.
    const rows = [
      { hourStart: Temporal.Instant.from('2026-09-26T13:00:00Z'), bookings: 3 }, // 01:00 NZST
      { hourStart: Temporal.Instant.from('2026-09-26T14:00:00Z'), bookings: 5 }, // 03:00 NZDT
    ];
    const demand = localDemand(rows, zone);

    expect(demand.get('2026-09-27|1')).toBe(3);
    expect(demand.has('2026-09-27|2')).toBe(false);
    expect(demand.get('2026-09-27|3')).toBe(5);
  });

  it('the mean follows the local weekday and hour across the change', () => {
    // Sundays 2026-03-29 (NZDT), 2026-04-05 (change day), 04-12, 04-19: the 4 weeks before 04-26.
    const sunday = Temporal.PlainDate.from('2026-04-26');
    const rows = [
      { hourStart: Temporal.Instant.from('2026-03-29T20:00:00Z'), bookings: 4 }, // Mon 09:00 NZDT? no: Mar 30 09:00
      { hourStart: Temporal.Instant.from('2026-04-11T20:00:00Z'), bookings: 4 }, // Sun 04-12 08:00 NZST
      { hourStart: Temporal.Instant.from('2026-04-18T20:00:00Z'), bookings: 8 }, // Sun 04-19 08:00 NZST
    ];
    const demand = localDemand(rows, zone);
    expect(expectedBookings(demand, sunday, 8)).toBe(3);
  });
});

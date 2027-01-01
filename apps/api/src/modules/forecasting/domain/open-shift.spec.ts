import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { forecastingMarkets } from '../../../../test/support/forecasting-markets';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { instantOf } from './forecast';
import {
  cancelOpenShift,
  claimOpenShift,
  createOpenShift,
  parseClock,
  releaseOpenShift,
  startOf,
  type OpenShiftState,
} from './open-shift';

const code = (code: string) => expect.objectContaining({ code }) as Error;
const ID = '00000000-0000-4000-8000-000000000001' as Id<'OpenShift'>;

describe.each(TEST_MARKET_IDS)('open shifts in market %s', (marketId) => {
  const settings = forecastingMarkets.settings(marketId);
  const timeZone = forecastingMarkets.timeZone(marketId);
  /** 08:00 local on 2027-03-01. */
  const NOW = instantOf('2027-03-01', 8 * 60, timeZone);
  const input = {
    id: ID,
    serviceAreaCode: 'area-1',
    date: '2027-03-01',
    start: '12:00',
    minutes: 120,
    wanted: 2,
    createdBy: 'admin-1',
  };
  const open = (): OpenShiftState => createOpenShift(input, NOW, timeZone, settings);
  const courier = (accountId: string) => ({ accountId, eligible: true });

  it('opens a shift within the horizon, in the future, in quarter hours', () => {
    const shift = open();
    expect(shift).toMatchObject({ startMinute: 720, minutes: 120, status: 'open', version: 1 });
    expect(startOf(shift, timeZone).toString()).toBe(
      instantOf('2027-03-01', 720, timeZone).toString(),
    );
  });

  it('refuses a bad time, size, day or a start in the past', () => {
    const create = (change: Partial<typeof input>) =>
      createOpenShift({ ...input, ...change }, NOW, timeZone, settings);
    expect(() => create({ start: '12:10' })).toThrow(code('forecasting.time-invalid'));
    expect(() => create({ minutes: 45 })).toThrow(code('forecasting.time-invalid'));
    expect(() => create({ start: '23:00', minutes: 120 })).toThrow(
      code('forecasting.time-invalid'),
    );
    expect(() => create({ wanted: 0 })).toThrow(code('forecasting.wanted-invalid'));
    expect(() => create({ date: '2027-02-28' })).toThrow(code('forecasting.date-invalid'));
    const beyond = Temporal.PlainDate.from('2027-03-01')
      .add({ days: settings.horizonDays })
      .toString();
    expect(() => create({ date: beyond })).toThrow(code('forecasting.date-invalid'));
    expect(() => create({ start: '07:00' })).toThrow(code('forecasting.open-shift.started'));
    expect(() => parseClock('24:00')).toThrow(code('forecasting.time-invalid'));
  });

  it('lets gig couriers take it until full, once each, within the day limit', () => {
    const one = claimOpenShift(open(), courier('c1'), 0, NOW, timeZone, settings);
    expect(one.claims.map((claim) => claim.courierAccountId)).toEqual(['c1']);
    expect(() => claimOpenShift(one, courier('c1'), 0, NOW, timeZone, settings)).toThrow(
      code('forecasting.open-shift.taken'),
    );
    const two = claimOpenShift(one, courier('c2'), 0, NOW, timeZone, settings);
    expect(() => claimOpenShift(two, courier('c3'), 0, NOW, timeZone, settings)).toThrow(
      code('forecasting.open-shift.full'),
    );
    expect(() =>
      claimOpenShift(
        open(),
        courier('c4'),
        settings.openShifts.maxPerCourierPerDay,
        NOW,
        timeZone,
        settings,
      ),
    ).toThrow(code('forecasting.open-shift.day-limit'));
    expect(() =>
      claimOpenShift(open(), { accountId: 'e1', eligible: false }, 0, NOW, timeZone, settings),
    ).toThrow(code('forecasting.courier-not-eligible'));
  });

  it('closes taking at the cut-off before the start', () => {
    const shift = open();
    const cutoff = startOf(shift, timeZone).subtract({
      minutes: settings.openShifts.claimCutoffMinutes,
    });
    expect(() => claimOpenShift(shift, courier('c1'), 0, cutoff, timeZone, settings)).toThrow(
      code('forecasting.open-shift.closed'),
    );
  });

  it('lets a courier go without penalty until the start', () => {
    const taken = claimOpenShift(open(), courier('c1'), 0, NOW, timeZone, settings);
    const released = releaseOpenShift(taken, 'c1', NOW, timeZone);
    expect(released.claims).toEqual([]);
    expect(released.version).toBe(taken.version + 1);
    expect(() => releaseOpenShift(released, 'c1', NOW, timeZone)).toThrow(
      code('forecasting.open-shift.not-taken'),
    );
    expect(() => releaseOpenShift(taken, 'c1', startOf(taken, timeZone), timeZone)).toThrow(
      code('forecasting.open-shift.started'),
    );
  });

  it('cancels before the start, once; a cancelled shift takes no one', () => {
    const cancelled = cancelOpenShift(open(), NOW, timeZone);
    expect(cancelled).toMatchObject({ status: 'cancelled', version: 2 });
    expect(cancelled.cancelledAt?.toString()).toBe(NOW.toString());
    expect(() => cancelOpenShift(cancelled, NOW, timeZone)).toThrow(
      code('forecasting.open-shift.cancelled'),
    );
    expect(() => claimOpenShift(cancelled, courier('c1'), 0, NOW, timeZone, settings)).toThrow(
      code('forecasting.open-shift.cancelled'),
    );
    expect(() => cancelOpenShift(open(), startOf(open(), timeZone), timeZone)).toThrow(
      code('forecasting.open-shift.started'),
    );
  });
});

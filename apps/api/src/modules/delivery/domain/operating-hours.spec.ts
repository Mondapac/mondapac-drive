import { Temporal } from '@mondapac-drive/shared-kernel';
import type { OperatingHours } from './market-settings';
import { assertOpen, type DeliveryWindow } from './schedule';

/** The code of the domain error the call throws, or undefined when it throws none. */
function codeOf(call: () => unknown): string | undefined {
  try {
    call();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

const open = (from: string, to: string) => ({ open: from, close: to });
const HOURS: OperatingHours = {
  week: {
    mon: open('07:00', '21:00'),
    tue: open('07:00', '21:00'),
    wed: open('07:00', '21:00'),
    thu: open('07:00', '21:00'),
    fri: open('07:00', '21:00'),
    sat: open('09:00', '17:00'),
    sun: null,
  },
  closedDates: [{ date: '2026-12-25', label: 'Christmas Day' }],
};

const at = (local: string, zone: string) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant();

describe.each([['Australia/Brisbane'], ['Pacific/Auckland']])(
  'operating hours in the Market zone (%s)',
  (zone) => {
    const onDemand = (local: string) =>
      codeOf(() => assertOpen(HOURS, zone, 'on_demand', at(local, zone)));
    const scheduled = (start: string, end: string) => {
      const window: DeliveryWindow = { start: at(start, zone), end: at(end, zone) };
      return codeOf(() =>
        assertOpen(HOURS, zone, 'scheduled', at('2026-12-13T12:00', zone), window),
      );
    };

    it('takes an on-demand delivery only while open', () => {
      expect(onDemand('2026-12-14T07:00')).toBeUndefined();
      expect(onDemand('2026-12-14T06:59')).toBe('schedule.closed');
      expect(onDemand('2026-12-14T21:00')).toBe('schedule.closed');
      // Sunday 13 December is closed all day; Christmas is a closed date.
      expect(onDemand('2026-12-13T12:00')).toBe('schedule.closed');
      expect(onDemand('2026-12-25T12:00')).toBe('schedule.closed');
    });

    it('takes a scheduled window that lies inside one open day', () => {
      expect(scheduled('2026-12-19T15:00', '2026-12-19T17:00')).toBeUndefined();
      expect(scheduled('2026-12-19T16:00', '2026-12-19T18:00')).toBe('schedule.closed');
      expect(scheduled('2026-12-25T10:00', '2026-12-25T12:00')).toBe('schedule.closed');
    });

    it('is always open without operating hours', () => {
      expect(
        codeOf(() => assertOpen(undefined, zone, 'on_demand', at('2026-12-13T03:00', zone))),
      ).toBeUndefined();
    });
  },
);

import { ApiError } from '../api/client';
import type { Clock } from '../platform/clock/clock';
import type { OpenShiftsApi } from './api';
import type { CourierOpenShift } from './schemas';

interface Options {
  readonly clock: Clock;
  readonly requireSession: () => void;
  /** Whether this courier is an employee (employees do not take open shifts). */
  readonly isEmployee: () => boolean;
}

/** The mock's day limit (the API's is a panel setting of the Market). */
export const MOCK_OPEN_SHIFTS_PER_DAY = 1;

/** The open-shift routes in memory: three sample shifts over the next two days. */
export function createMockOpenShifts({ clock, requireSession, isEmployee }: Options) {
  const flags = { offered: true, eligible: null as boolean | null };
  const dayAfter = (days: number) =>
    new Date(clock.now() + days * 86_400_000).toISOString().slice(0, 10);
  const shifts = new Map<string, CourierOpenShift & { takenByMe: boolean }>();
  const seed = [
    { id: 'open-1', days: 1, start: '11:00', minutes: 180, wanted: 3, taken: 1 },
    { id: 'open-2', days: 1, start: '17:00', minutes: 240, wanted: 4, taken: 4 },
    { id: 'open-3', days: 2, start: '10:30', minutes: 300, wanted: 2, taken: 0 },
  ];
  for (const s of seed) {
    shifts.set(s.id, {
      id: s.id,
      serviceAreaCode: 'greater-brisbane',
      date: dayAfter(s.days),
      start: s.start,
      minutes: s.minutes,
      wanted: s.wanted,
      taken: s.taken,
      mine: false,
      takenByMe: false,
    });
  }
  const view = ({ takenByMe, ...shift }: CourierOpenShift & { takenByMe: boolean }) => ({
    ...shift,
    mine: takenByMe,
  });
  const find = (id: string) => {
    const shift = shifts.get(id);
    if (!shift) throw new ApiError(404, 'forecasting.open-shift.not-found');
    return shift;
  };

  const api: OpenShiftsApi = {
    openShifts() {
      requireSession();
      return Promise.resolve({
        timeZone: 'UTC',
        offered: flags.offered,
        shifts: flags.offered ? [...shifts.values()].map(view) : [],
      });
    },
    claimOpenShift(id) {
      requireSession();
      if (!(flags.eligible ?? !isEmployee()))
        return Promise.reject(new ApiError(403, 'forecasting.courier-not-eligible'));
      const shift = find(id);
      if (shift.takenByMe) return Promise.reject(new ApiError(409, 'forecasting.open-shift.taken'));
      if (shift.taken >= shift.wanted) {
        return Promise.reject(new ApiError(409, 'forecasting.open-shift.full'));
      }
      const sameDay = [...shifts.values()].filter((s) => s.takenByMe && s.date === shift.date);
      if (sameDay.length >= MOCK_OPEN_SHIFTS_PER_DAY) {
        return Promise.reject(new ApiError(409, 'forecasting.open-shift.day-limit'));
      }
      const next = { ...shift, taken: shift.taken + 1, takenByMe: true };
      shifts.set(id, next);
      return Promise.resolve(view(next));
    },
    releaseOpenShift(id) {
      requireSession();
      const shift = find(id);
      if (!shift.takenByMe) {
        return Promise.reject(new ApiError(409, 'forecasting.open-shift.not-taken'));
      }
      const next = { ...shift, taken: shift.taken - 1, takenByMe: false };
      shifts.set(id, next);
      return Promise.resolve(view(next));
    },
  };
  return {
    api,
    inspect: {
      setOffered(offered: boolean) {
        flags.offered = offered;
      },
      /** Overrides who may take a shift (by default, anyone but an employee). */
      setEligible(eligible: boolean) {
        flags.eligible = eligible;
      },
    },
  };
}

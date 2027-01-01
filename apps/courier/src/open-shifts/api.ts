import type { z } from 'zod';
import { courierOpenShift, courierOpenShifts, type CourierOpenShift } from './schemas';
import type { CourierOpenShifts } from './schemas';

/** The open-shifts part of `CourierApi` (package 100's courier routes). */
export interface OpenShiftsApi {
  openShifts(): Promise<CourierOpenShifts>;
  /**
   * Takes an open shift. Refusals: 403 `forecasting.courier-not-eligible` (employees, inactive
   * couriers); 409 `forecasting.open-shift.full`, `.closed`, `.cancelled`, `.taken`,
   * `.day-limit`; 404 `forecasting.open-shift.not-found`.
   */
  claimOpenShift(id: string): Promise<CourierOpenShift>;
  /** Lets a taken shift go before it starts; never penalised. 409 `.not-taken`, `.started`. */
  releaseOpenShift(id: string): Promise<CourierOpenShift>;
}

/** The HTTP client's `call`, so that sessions, timeouts and errors stay in one place. */
type Call = <T>(
  method: string,
  route: () => string,
  schema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

export const OPEN_SHIFT_ROUTES = {
  list: '/forecasting/courier/open-shifts',
  claim: (id: string, segment: (id: string) => string) =>
    `/forecasting/courier/open-shifts/${segment(id)}/claim`,
  release: (id: string, segment: (id: string) => string) =>
    `/forecasting/courier/open-shifts/${segment(id)}/release`,
} as const;

export function createHttpOpenShiftsApi(
  call: Call,
  segment: (id: string) => string,
): OpenShiftsApi {
  return {
    openShifts: () => call('GET', () => OPEN_SHIFT_ROUTES.list, courierOpenShifts),
    claimOpenShift: (id) =>
      call('POST', () => OPEN_SHIFT_ROUTES.claim(id, segment), courierOpenShift, {}),
    releaseOpenShift: (id) =>
      call('POST', () => OPEN_SHIFT_ROUTES.release(id, segment), courierOpenShift, {}),
  };
}

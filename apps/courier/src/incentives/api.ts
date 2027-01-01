import type { z } from 'zod';
import { courierIncentives, demandMap, type CourierIncentives, type DemandMap } from './schemas';

/** The incentives part of `CourierApi` (handoff 98's courier routes). */
export interface IncentivesApi {
  /** The courier's tier, campaigns and this week's awards; `offered` false unless they are on. */
  incentives(): Promise<CourierIncentives>;
  /** Where it is busy now. */
  demandMap(): Promise<DemandMap>;
}

/** The HTTP client's `call`, so that sessions, timeouts and errors stay in one place. */
type Call = <T>(method: string, route: () => string, schema: z.ZodType<T>) => Promise<T>;

export const INCENTIVE_ROUTES = {
  me: '/incentives/courier/me',
  demand: '/incentives/courier/demand',
} as const;

export function createHttpIncentivesApi(call: Call): IncentivesApi {
  return {
    incentives: () => call('GET', () => INCENTIVE_ROUTES.me, courierIncentives),
    demandMap: () => call('GET', () => INCENTIVE_ROUTES.demand, demandMap),
  };
}

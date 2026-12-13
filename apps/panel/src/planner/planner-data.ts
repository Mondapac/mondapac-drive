import 'server-only';
import { serverGet, type ServerGet } from '../server/server-fetch.ts';
import { dayPath, type PlannerDay } from './model.ts';

/** One day's plan: windows with their unplanned deliveries and routes (`dispatch.route.view`). */
export function readPlannerDay(date: string, area: string): Promise<ServerGet<PlannerDay>> {
  return serverGet<PlannerDay>(dayPath(date, area));
}

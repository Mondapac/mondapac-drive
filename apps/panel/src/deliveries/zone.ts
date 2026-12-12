import 'server-only';
import { getTimeZone } from 'next-intl/server';
import { panelConfig } from '../server/config.ts';

/** The Market's time zone (PANEL_TIME_ZONE) for a page: every delivery time is shown in it. */
export async function deliveryZone(): Promise<string> {
  return getTimeZone();
}

/** The Market's time zone outside a page render (the CSV export's route handler). */
export function exportZone(): string {
  return panelConfig().timeZone;
}

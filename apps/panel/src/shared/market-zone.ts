import { useTimeZone } from 'next-intl';

/**
 * The Market's time zone in a client component: the root layout hands next-intl's provider the
 * zone of PANEL_TIME_ZONE. UTC only stands in where no provider set one (a test).
 */
export function useMarketTimeZone(): string {
  return useTimeZone() ?? 'UTC';
}

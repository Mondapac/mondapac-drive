import { getRequestConfig } from 'next-intl/server';
import { panelConfig } from '../server/config.ts';

// The locale is the Market's (PANEL_LOCALE, ADR-0033 decision 10), and so is the time zone every
// time is shown in (PANEL_TIME_ZONE; getTimeZone() and useTimeZone() read it). The message
// catalogue is still the one English one until a Market needs another language.
export default getRequestConfig(async () => ({
  locale: panelConfig().locale,
  timeZone: panelConfig().timeZone,
  messages: (await import('../../messages/en.json')).default,
}));

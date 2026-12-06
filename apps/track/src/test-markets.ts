// What the tracking page differs in by Market, for tests: AU and the synthetic ZZ (the API's
// test fixture: its support number and PIN length, and its time zone).
export const TEST_MARKETS = [
  {
    code: 'AU',
    supportPhone: '+61700000000',
    pinDigits: 4,
    timeZone: 'Australia/Brisbane',
    locale: 'en-AU',
  },
  {
    code: 'ZZ',
    supportPhone: '+9991000001',
    pinDigits: 6,
    timeZone: 'Pacific/Auckland',
    locale: 'en',
  },
] as const;

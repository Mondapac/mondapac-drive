import { agentsSchema } from './agents-config';

describe('agentsSchema', () => {
  const VALID = {
    defaultRateBps: 500,
    maxRateBps: 3000,
    codeTtlHours: 72,
    codeMaxTtlHours: 336,
    qualifyingDeliveries: 10,
    commissionMonths: 6,
    messagesPer10Minutes: 30,
    referralAttemptsPerHour: 10,
    payoutAccountCountry: 'AU',
    payoutReturnUrl: 'https://drive.example.test/agent/payouts/return',
    payoutRefreshUrl: 'https://drive.example.test/agent/payouts/refresh',
  };

  it('accepts a complete section', () => {
    expect(agentsSchema.parse(VALID)).toEqual(VALID);
  });

  it.each([
    ['a default above the ceiling', { defaultRateBps: 3500 }],
    ['a rate above 100 %', { maxRateBps: 10_001 }],
    ['a fractional rate', { defaultRateBps: 12.5 }],
    ['a code lifetime above its ceiling', { codeTtlHours: 400 }],
    ['a code lifetime of zero', { codeTtlHours: 0 }],
    ['a ceiling above 30 days', { codeMaxTtlHours: 721 }],
    ['no qualifying delivery', { qualifyingDeliveries: 0 }],
    ['a window of zero months', { commissionMonths: 0 }],
    ['an http return url', { payoutReturnUrl: 'http://drive.example.test/r' }],
    ['a country in lower case', { payoutAccountCountry: 'au' }],
    ['an unknown key', { extra: true }],
  ])('rejects %s', (_, change) => {
    expect(agentsSchema.safeParse({ ...VALID, ...change }).success).toBe(false);
  });
});

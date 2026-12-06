import { agentsSchema } from './agents-config';

describe('agentsSchema', () => {
  const VALID = {
    defaultRateBps: 500,
    maxRateBps: 3000,
    codeTtlHours: 72,
    codeMaxTtlHours: 336,
    referralBackdateDays: 31,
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
    ['a backdating above a year', { referralBackdateDays: 366 }],
    ['an unknown key', { extra: true }],
  ])('rejects %s', (_, change) => {
    expect(agentsSchema.safeParse({ ...VALID, ...change }).success).toBe(false);
  });
});

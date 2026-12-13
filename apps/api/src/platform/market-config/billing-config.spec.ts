import { billingSchema } from './billing-config';

describe('billingSchema', () => {
  const VALID = {
    taxLabel: 'GST',
    cancellationFeeBps: { scheduled: 0, assigned: 2500, 'at-pickup': 5000 },
  };

  it('accepts a complete section', () => {
    expect(billingSchema.parse(VALID)).toEqual(VALID);
  });

  it('accepts a section that lists no cancellation fee', () => {
    expect(billingSchema.safeParse({ taxLabel: 'VAT', cancellationFeeBps: {} }).success).toBe(true);
  });

  it.each([
    ['no tax label', { taxLabel: '' }],
    ['a share above 100 %', { cancellationFeeBps: { assigned: 10_001 } }],
    ['a fractional share', { cancellationFeeBps: { assigned: 12.5 } }],
    ['a status that cannot be cancelled', { cancellationFeeBps: { delivered: 100 } }],
    ['an unknown key', { extra: true }],
  ])('rejects %s', (_, change) => {
    expect(billingSchema.safeParse({ ...VALID, ...change }).success).toBe(false);
  });
});

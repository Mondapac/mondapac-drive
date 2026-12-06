import { money, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, agentsMarkets, ZZ } from '../../../../test/support/agents-markets';
import {
  canonicalCode,
  canonicalContact,
  contactHint,
  formatCode,
  redeem,
  release,
  reserve,
  revoke,
  statusOf,
  usableAt,
  type VerificationCode,
} from './codes';
import { commissionOf, parseNetSale, saleFingerprint, type CommissionLine } from './commission';
import { AgentsDomainError } from './errors';
import {
  isTodayOrLater,
  parseDayOrInstant,
  parsePeriod,
  periodBounds,
  periodOf,
  periodsBetween,
} from './periods';
import { checkRate, nextRateAfter, rateAt, type RateChange } from './rates';
import { coversInstant, endReferral, type Referral } from './referral';
import { approve, draftStatement, markPaid } from './statement';

const at = (text: string) => Temporal.Instant.from(text);
const refusal = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof AgentsDomainError) return error.code;
    throw error;
  }
  throw new Error('expected a refusal');
};

const MARKETS = [
  ['AU', agentsMarkets.get(AU)],
  ['ZZ', agentsMarkets.get(ZZ)],
] as const;

describe('verification codes', () => {
  const NOW = at('2031-03-10T00:00:00Z');
  const code = (overrides: Partial<VerificationCode> = {}): VerificationCode => ({
    id: 'code-1' as Id<'VerificationCode'>,
    codeHash: new Uint8Array(32),
    contactKind: 'email',
    contactHash: new Uint8Array(32),
    contactHint: 'ja…@ex…com',
    rateBps: null,
    status: 'issued',
    issuedByAccountId: 'admin-1',
    issuedAt: NOW,
    expiresAt: NOW.add({ hours: 72 }),
    reservedUntil: null,
    reservationId: null,
    redeemedAt: null,
    agentId: null,
    revokedAt: null,
    revokedByAccountId: null,
    version: 1,
    ...overrides,
  });

  it('formats 12 random bytes as three groups of Crockford characters, read back in one form', () => {
    const formatted = formatCode(new Uint8Array([0, 1, 2, 3, 30, 31, 32, 63, 255, 10, 18, 27]));
    expect(formatted).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(canonicalCode(formatted)).toBe(formatted.replaceAll('-', ''));
    expect(canonicalCode(` ${formatted.toLowerCase()} `)).toBe(formatted.replaceAll('-', ''));
    expect(canonicalCode('OIL0-0000-0000')).toBe('011000000000');
    expect(canonicalCode('UUUU-0000-0000')).toBeNull();
    expect(canonicalCode('short')).toBeNull();
    expect(canonicalCode(42)).toBeNull();
  });

  it('binds to an email or an E.164 phone in canonical form, with a masked hint', () => {
    expect(canonicalContact('email', ' Jane.Doe@Example.COM ', 'email')).toBe(
      'jane.doe@example.com',
    );
    expect(canonicalContact('phone', '+61 (412) 345-678', 'phone')).toBe('+61412345678');
    expect(refusal(() => canonicalContact('phone', '0412345678', 'phone'))).toBe(
      'validation.failed',
    );
    expect(refusal(() => canonicalContact('email', 'not-an-address', 'email'))).toBe(
      'validation.failed',
    );
    expect(contactHint('email', 'jane.doe@example.com')).toBe('ja…@ex…com');
    expect(contactHint('phone', '+61412345678')).toBe('+61…678');
  });

  it('reads expired past its expiry, and is usable only while issued and not held by another join', () => {
    expect(statusOf(code(), NOW.add({ hours: 72 }))).toBe('expired');
    expect(statusOf(code(), NOW.add({ hours: 71 }))).toBe('issued');
    const held = reserve(code(), 'join-a', NOW);
    expect(usableAt(held, NOW.add({ seconds: 1 }))).toBe(false);
    expect(usableAt(held, NOW.add({ seconds: 1 }), 'join-a')).toBe(true);
    // A reservation that ran out frees the code for another join.
    expect(usableAt(held, NOW.add({ seconds: 600 }))).toBe(true);
    expect(release(held, 'join-b')).toBe(held);
    expect(release(held, 'join-a').reservationId).toBeNull();
  });

  it('is redeemed once, by the join that holds it, and revoked only before use', () => {
    const held = reserve(code(), 'join-a', NOW);
    expect(refusal(() => redeem(held, 'agent-1' as Id<'Agent'>, 'join-b', NOW))).toBe(
      'agents.code-rejected',
    );
    const used = redeem(held, 'agent-1' as Id<'Agent'>, 'join-a', NOW);
    expect(used).toEqual(
      expect.objectContaining({ status: 'redeemed', agentId: 'agent-1', reservationId: null }),
    );
    expect(refusal(() => redeem(used, 'agent-2' as Id<'Agent'>, null, NOW))).toBe(
      'agents.code-rejected',
    );
    expect(refusal(() => revoke(used, 'admin-1', NOW))).toBe('agents.code-state');
    expect(revoke(code(), 'admin-1', NOW).status).toBe('revoked');
    expect(refusal(() => reserve(code({ status: 'revoked' }), 'join-a', NOW))).toBe(
      'agents.code-rejected',
    );
  });
});

describe('rates', () => {
  const change = (rateBps: number, from: string, setAt = from): RateChange => ({
    id: `rate-${rateBps}` as Id<'AgentRate'>,
    agentId: 'agent-1' as Id<'Agent'>,
    rateBps,
    effectiveFrom: at(from),
    setAt: at(setAt),
    setByAccountId: null,
  });

  it.each(MARKETS)('accepts 0 to the Market ceiling in whole basis points (%s)', (_, settings) => {
    expect(checkRate(0, settings.maxRateBps)).toBe(0);
    expect(checkRate(settings.maxRateBps, settings.maxRateBps)).toBe(settings.maxRateBps);
    expect(refusal(() => checkRate(settings.maxRateBps + 1, settings.maxRateBps))).toBe(
      'validation.failed',
    );
    expect(refusal(() => checkRate(12.5, settings.maxRateBps))).toBe('validation.failed');
    expect(refusal(() => checkRate('500', settings.maxRateBps))).toBe('validation.failed');
  });

  it('applies the latest change not after the instant, the one set last on a tie', () => {
    const history = [
      change(500, '2031-01-01T00:00:00Z'),
      change(800, '2031-03-01T00:00:00Z'),
      change(900, '2031-03-01T00:00:00Z', '2031-03-01T01:00:00Z'),
      change(1000, '2031-06-01T00:00:00Z'),
    ];
    expect(rateAt(history, at('2030-12-31T23:59:59Z'))).toBeNull();
    expect(rateAt(history, at('2031-02-28T00:00:00Z'))?.rateBps).toBe(500);
    expect(rateAt(history, at('2031-03-01T00:00:00Z'))?.rateBps).toBe(900);
    expect(nextRateAfter(history, at('2031-03-02T00:00:00Z'))?.rateBps).toBe(1000);
    expect(nextRateAfter(history, at('2031-06-01T00:00:00Z'))).toBeNull();
  });
});

describe('commission', () => {
  it.each(MARKETS)(
    'is net sales x rate, rounded half away from zero, so a refund cancels exactly (%s)',
    (_, settings) => {
      const { currency } = settings;
      const sale = money(10_005n, currency);
      const refund = money(-10_005n, currency);
      // 10 005 x 250 / 10 000 = 250.125 -> 250; 10 005 x 50 / 10 000 = 50.025 -> 50;
      // 1 x 5 000 / 10 000 = 0.5 -> 1, and -0.5 -> -1.
      expect(commissionOf(sale, 250)).toEqual(money(250n, currency));
      expect(commissionOf(refund, 250)).toEqual(money(-250n, currency));
      expect(commissionOf(money(1n, currency), 5000)).toEqual(money(1n, currency));
      expect(commissionOf(money(-1n, currency), 5000)).toEqual(money(-1n, currency));
      expect(commissionOf(sale, 0)).toEqual(money(0n, currency));
    },
  );

  it.each(MARKETS)('checks a fact in the Market currency, never from the future (%s)', (_, s) => {
    const now = at('2031-03-10T00:00:00Z');
    const fact = {
      id: 'sale-1',
      shopId: 'shop-1',
      orderId: 'order-1',
      netAmount: '-1500',
      currency: s.currency,
      occurredAt: '2031-03-09T10:00:00Z',
    };
    const sale = parseNetSale(fact, s.currency, now);
    expect(sale.netSales).toEqual(money(-1500n, s.currency));
    expect(saleFingerprint(sale)).toBe(saleFingerprint(parseNetSale(fact, s.currency, now)));
    expect(saleFingerprint(sale)).not.toBe(
      saleFingerprint(parseNetSale({ ...fact, netAmount: '-1501' }, s.currency, now)),
    );
    const other = s.currency === 'AUD' ? 'JPY' : 'AUD';
    expect(refusal(() => parseNetSale({ ...fact, currency: other }, s.currency, now))).toBe(
      'agents.sale-currency',
    );
    for (const broken of [
      { ...fact, netAmount: '15.00' },
      { ...fact, netAmount: 1500 },
      { ...fact, occurredAt: '2031-03-10T00:02:00Z' },
      { ...fact, orderId: undefined },
      { ...fact, period: '2031-03-01/2031-03-31' },
      { ...fact, shopId: 'shop 1' },
      { ...fact, netAmount: '100000000001' },
    ]) {
      expect(refusal(() => parseNetSale(broken, s.currency, now))).toBe('validation.failed');
    }
    expect(
      parseNetSale(
        { ...fact, orderId: undefined, period: '2031-03-01/2031-03-07' },
        s.currency,
        now,
      ).period,
    ).toBe('2031-03-01/2031-03-07');
  });
});

describe('periods', () => {
  it.each(MARKETS)('are calendar months in the Market time zone (%s)', (code, settings) => {
    const { timeZone } = settings;
    // 2031-03-31T14:30Z is already April in Brisbane (+10) and in Auckland (+13 in March);
    // 11:30Z is April in Auckland only.
    expect(periodOf(at('2031-03-31T14:30:00Z'), timeZone)).toBe('2031-04');
    expect(periodOf(at('2031-03-31T11:30:00Z'), timeZone)).toBe(
      code === 'AU' ? '2031-03' : '2031-04',
    );
    const march = parsePeriod('2031-03')!;
    const bounds = periodBounds(march, timeZone);
    expect(periodOf(bounds.start, timeZone)).toBe('2031-03');
    expect(periodOf(bounds.end.subtract({ nanoseconds: 1 }), timeZone)).toBe('2031-03');
    expect(periodOf(bounds.end, timeZone)).toBe('2031-04');
    expect(periodsBetween(parsePeriod('2030-11')!, march)).toEqual([
      '2030-11',
      '2030-12',
      '2031-01',
      '2031-02',
      '2031-03',
    ]);
    expect(parsePeriod('2031-13')).toBeNull();
    expect(parsePeriod('2031-3')).toBeNull();
  });

  it.each(MARKETS)('read a day as its start in the Market time zone (%s)', (_, settings) => {
    const { timeZone } = settings;
    const day = parseDayOrInstant('2031-03-20', timeZone, 'effectiveFrom');
    expect(day.toZonedDateTimeISO(timeZone).toPlainDateTime().toString()).toBe(
      '2031-03-20T00:00:00',
    );
    expect(parseDayOrInstant('2031-03-20T05:00:00Z', timeZone, 'x')).toEqual(
      at('2031-03-20T05:00:00Z'),
    );
    expect(refusal(() => parseDayOrInstant('2031-02-30', timeZone, 'x'))).toBe('validation.failed');
    expect(refusal(() => parseDayOrInstant('soon', timeZone, 'x'))).toBe('validation.failed');
    const now = at('2031-03-20T06:00:00Z');
    expect(
      isTodayOrLater(now.toZonedDateTimeISO(timeZone).startOfDay().toInstant(), now, timeZone),
    ).toBe(true);
    expect(isTodayOrLater(now.subtract({ hours: 24 }), now, timeZone)).toBe(false);
  });
});

describe('referrals', () => {
  const referral: Referral = {
    id: 'ref-1' as Id<'Referral'>,
    agentId: 'agent-1' as Id<'Agent'>,
    shopId: 'shop-1',
    startsAt: at('2031-03-01T00:00:00Z'),
    createdByAccountId: 'admin-1',
    createdAt: at('2031-03-01T00:00:00Z'),
    endedAt: null,
    endReason: null,
    endedByAccountId: null,
    version: 1,
  };

  it('covers from its start until it ends, and ends only once', () => {
    expect(coversInstant(referral, at('2031-02-28T23:59:59Z'))).toBe(false);
    expect(coversInstant(referral, at('2031-03-01T00:00:00Z'))).toBe(true);
    const ended = endReferral(referral, 'reassigned', 'admin-1', at('2031-03-10T00:00:00Z'));
    expect(coversInstant(ended, at('2031-03-09T23:59:59Z'))).toBe(true);
    expect(coversInstant(ended, at('2031-03-10T00:00:00Z'))).toBe(false);
    expect(refusal(() => endReferral(ended, 'ended', 'admin-1', at('2031-03-11T00:00:00Z')))).toBe(
      'agents.referral-ended',
    );
    // One that has not started yet ends at its own start: it never covered anything.
    const early = endReferral(referral, 'ended', 'admin-1', at('2031-02-20T00:00:00Z'));
    expect(early.endedAt).toEqual(referral.startsAt);
  });
});

describe('statements', () => {
  const line = (amount: bigint, currency: string): CommissionLine => ({
    id: `line-${amount}` as Id<'CommissionLine'>,
    saleId: `sale-${amount}`,
    agentId: 'agent-1' as Id<'Agent'>,
    referralId: 'ref-1' as Id<'Referral'>,
    shopId: 'shop-1',
    orderId: null,
    netSales: money(amount * 20n, currency),
    rateBps: 500,
    commission: money(amount, currency),
    occurredAt: at('2031-03-05T00:00:00Z'),
    recordedAt: at('2031-03-05T00:00:00Z'),
    statementId: null,
  });

  it.each(MARKETS)('total the open lines, and never ask to pay zero or less (%s)', (_, s) => {
    const base = {
      id: 'st-1' as Id<'Statement'>,
      agentId: 'agent-1' as Id<'Agent'>,
      period: parsePeriod('2031-03')!,
      currency: s.currency,
      byAccountId: 'admin-1',
      now: at('2031-04-02T00:00:00Z'),
    };
    const draft = draftStatement({
      ...base,
      lines: [line(500n, s.currency), line(-100n, s.currency)],
    });
    expect(draft).toEqual(
      expect.objectContaining({ total: money(400n, s.currency), lineCount: 2, status: 'accrued' }),
    );
    expect(
      draftStatement({ ...base, lines: [line(100n, s.currency), line(-100n, s.currency)] }),
    ).toBeNull();
    expect(draftStatement({ ...base, lines: [] })).toBeNull();

    const now = at('2031-04-03T00:00:00Z');
    expect(refusal(() => markPaid(draft!, 'BANK-1', 'admin-1', now))).toBe(
      'agents.statement-state',
    );
    const approved = approve(draft!, 'admin-1', now);
    expect(refusal(() => approve(approved, 'admin-1', now))).toBe('agents.statement-state');
    expect(refusal(() => markPaid(approved, 'BANK<1>', 'admin-1', now))).toBe('validation.failed');
    expect(markPaid(approved, ' BANK-1 ', 'admin-1', now)).toEqual(
      expect.objectContaining({ status: 'paid', paymentReference: 'BANK-1', paidAt: now }),
    );
  });
});

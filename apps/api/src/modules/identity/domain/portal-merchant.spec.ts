import { parseMarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { Id } from '@mondapac-drive/shared-kernel';
import { parseBusinessNumber } from './business-number';
import { Merchant, parsePhone } from './merchant';

// A store's sign-up rules (package 106), in both Markets' terms.

const NOW = Temporal.Instant.from('2027-01-01T00:00:00Z');
const LATER = Temporal.Instant.from('2027-01-02T00:00:00Z');

describe('parseBusinessNumber', () => {
  it.each(['51 824 753 556', '51824753556'])('accepts the valid ABN %s as 11 digits', (raw) => {
    expect(parseBusinessNumber(raw, 'abn')).toEqual({ ok: true, value: '51824753556' });
  });

  it.each([
    ['51 824 753 557', 'checksum'],
    ['15 824 753 556', 'checksum'],
    ['5182475355', 'format'],
    ['518247535566', 'format'],
    ['51-824-753-556', 'format'],
    ['', 'format'],
  ])('refuses the ABN %s (%s)', (raw, rule) => {
    expect(parseBusinessNumber(raw, 'abn')).toEqual({
      ok: false,
      error: { code: 'business-number.invalid', rule },
    });
  });

  it('only bounds a number of a Market without a checksum', () => {
    expect(parseBusinessNumber('  HRB 12.345-6 ', 'none')).toEqual({
      ok: true,
      value: 'HRB 12.345-6',
    });
    expect(parseBusinessNumber('x'.repeat(33), 'none').ok).toBe(false);
    expect(parseBusinessNumber('<script>', 'none').ok).toBe(false);
  });
});

describe('parsePhone', () => {
  it('drops the separators and refuses what is no number', () => {
    expect(parsePhone('+61 (0) 400-000.000')).toBe('+610400000000');
    expect(parsePhone('12345')).toBeNull();
    expect(parsePhone('call me')).toBeNull();
  });
});

describe.each(['AU', 'ZZ'])('a store that signs itself up in %s', (code) => {
  const marketId = parseMarketId(code);
  if (!marketId.ok) throw new Error('bad market');
  const signedUp = () =>
    Merchant.signUp({
      id: '01990000-0000-7000-8000-000000000001' as Id<'Merchant'>,
      marketId: marketId.value,
      name: 'Corner Store',
      businessNumber: null,
      contactPhone: null,
      now: NOW,
    });

  it('waits for verification, and cannot be approved or suspended before it', () => {
    const merchant = signedUp();

    expect(merchant.state.state).toBe('pending-verification');
    expect(merchant.isActive).toBe(false);
    expect(merchant.approve(LATER).ok).toBe(false);
    expect(merchant.suspend(LATER).ok).toBe(false);
    expect(merchant.reinstate(LATER).ok).toBe(false);
  });

  it('waits for an admin in approval mode, and is active once approved', () => {
    const merchant = signedUp();

    expect(merchant.verify(true, LATER).ok).toBe(true);
    expect(merchant.state.state).toBe('pending-approval');
    expect(merchant.isActive).toBe(false);
    expect(merchant.approve(LATER).ok).toBe(true);
    expect(merchant.isActive).toBe(true);
    expect(merchant.decline('too late', LATER).ok).toBe(false);
    expect(merchant.verify(false, LATER).ok).toBe(false);
  });

  it('is active after verification when no approval is needed', () => {
    const merchant = signedUp();

    merchant.verify(false, LATER);

    expect(merchant.isActive).toBe(true);
  });

  it('keeps the reason of a decline, and stays declined', () => {
    const merchant = signedUp();
    merchant.verify(true, LATER);

    expect(merchant.decline('Not a food business', LATER).ok).toBe(true);
    expect(merchant.state).toMatchObject({
      state: 'declined',
      declineReason: 'Not a food business',
    });
    expect(merchant.approve(LATER).ok).toBe(false);
    expect(merchant.reinstate(LATER).ok).toBe(false);
  });
});

import { parseId, Temporal } from '@mondapac-drive/shared-kernel';
import type { Id, Population } from '@mondapac-drive/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import type { AccountState } from '../../domain/account';
import { firstNameOf } from '../../domain/display-name';
import { CourierFirstNameOf } from './courier-first-name-of.use-case';

const accountId = (() => {
  const parsed = parseId('01990000-0000-7000-8000-0000000000a2');
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'Account'>;
})();
const NOW = Temporal.Instant.from('2026-12-06T00:00:00Z');

describe('firstNameOf', () => {
  it.each([
    ['Amina Rahman', 'Amina'],
    ['  Omar   bin Khalid ', 'Omar'],
    ['Zainab', 'Zainab'],
    ['Abcdefghijklmnopqrstuvwxyz Long', 'Abcdefghijklmnopqrstuvwx'],
  ])('shows only the first word of %j', (name, first) => {
    expect(firstNameOf(name)).toBe(first);
  });

  it('answers null for an empty name', () => {
    expect(firstNameOf('   ')).toBeNull();
  });
});

describe.each([['AU'], ['ZZ']] as const)('identity.courier-first-name-of in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  let fakes: IdentityFakes;
  beforeEach(() => {
    fakes = new IdentityFakes();
  });
  const seed = (population: Population, overrides: Partial<AccountState> = {}) =>
    fakes.seedAccount({
      id: accountId,
      marketId: market.marketId,
      population,
      email: { typed: 'Me@Example.com', normalized: 'me@example.com' },
      displayName: 'Amina Rahman',
      status: 'active',
      emailVerifiedAt: NOW,
      signedUpAt: NOW,
      createdAt: NOW,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: NOW },
      ...overrides,
    });
  const ask = () =>
    new CourierFirstNameOf(openGate(), {
      unitOfWork: fakes.unitOfWork,
      accounts: fakes.accountRepository,
    }).execute(testCallContext(market, 'system'), { accountId });

  it('refuses every caller but the system', async () => {
    const query = new CourierFirstNameOf(openGate(), undefined as never);
    await expectSystemOnly(code, (context) => query.execute(context, { accountId }));
  });

  it("answers an active courier's first name only", async () => {
    seed('courier');
    await expect(ask()).resolves.toEqual({ ok: true, value: 'Amina' });
  });

  it.each<[string, Population, Partial<AccountState>]>([
    ['an admin', 'admin', {}],
    ["a merchant's account", 'merchant', {}],
    ['a disabled courier', 'courier', { status: 'disabled' }],
    ['a courier of another Market', 'courier', { marketId: code === 'AU' ? 'ZZ' : 'AU' } as never],
  ])('answers null for %s', async (_name, population, overrides) => {
    seed(population, overrides);
    await expect(ask()).resolves.toEqual({ ok: true, value: null });
  });

  it('answers null for an unknown account', async () => {
    await expect(ask()).resolves.toEqual({ ok: true, value: null });
  });
});

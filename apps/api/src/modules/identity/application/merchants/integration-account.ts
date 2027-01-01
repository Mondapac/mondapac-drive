import type { Id, MarketContext } from '@mondapac-drive/shared-kernel';
import type { AccountRepository } from '../ports/account.repository';
import type { MerchantMembershipRepository } from '../ports/merchant.repository';

/**
 * The account a merchant's API keys act as: its one member of the `merchant` population. The
 * portal's people are members too, so the first member is not necessarily it.
 */
export async function integrationAccountOf(
  deps: {
    readonly accounts: Pick<AccountRepository, 'findById'>;
    readonly memberships: Pick<MerchantMembershipRepository, 'activeMembersOf'>;
  },
  market: MarketContext,
  merchantId: Id<'Merchant'>,
): Promise<Id<'Account'> | null> {
  for (const accountId of await deps.memberships.activeMembersOf(market, merchantId)) {
    const account = await deps.accounts.findById(market, accountId);
    if (account?.state.population === 'merchant') return accountId;
  }
  return null;
}

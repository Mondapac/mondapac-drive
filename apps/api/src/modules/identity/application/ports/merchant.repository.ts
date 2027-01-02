import type { Id, MarketContext, Temporal } from '@mondapac-drive/shared-kernel';
import type { Merchant, MerchantMembership, MerchantStateCode } from '../../domain/merchant';

/**
 * The merchants of `identity` and their memberships. Every method runs in the caller's open unit
 * and takes the `MarketContext` only; a merchant of another Market is never read.
 */
export interface MerchantRepository {
  findById(market: MarketContext, id: Id<'Merchant'>): Promise<Merchant | null>;

  /** The merchants of the Market by name, then id (the operator's list). */
  list(market: MarketContext): Promise<Merchant[]>;

  /** At most 500 merchants, newest first, of one state or all (the review list). */
  listByState(market: MarketContext, state: MerchantStateCode | null): Promise<Merchant[]>;

  add(market: MarketContext, merchant: Merchant): Promise<void>;

  /** Stores a changed merchant at the version read; otherwise throws `StaleAggregateError`. */
  save(market: MarketContext, merchant: Merchant): Promise<void>;

  /** Stores of a sign-up nobody verified, created before `before`, by id. */
  listUnverifiedSignUps(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<Id<'Merchant'>[]>;

  /**
   * Deletes a self-signed store that is `pending-verification` or `declined` and whose people
   * never verified an address, with its accounts, memberships, assignments, invitations and
   * sessions. False, and nothing deleted, for any other store.
   */
  discardSignUp(market: MarketContext, id: Id<'Merchant'>): Promise<boolean>;
}

export interface MerchantMembershipRepository {
  /** The active membership of this account, or null. */
  findActiveByAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<MerchantMembership | null>;

  /** The accounts with an active membership of the merchant (its integration account). */
  activeMembersOf(market: MarketContext, merchantId: Id<'Merchant'>): Promise<Id<'Account'>[]>;

  add(market: MarketContext, membership: MerchantMembership): Promise<void>;

  /** Stores a changed membership at the version before it; otherwise `StaleAggregateError`. */
  save(market: MarketContext, membership: MerchantMembership): Promise<void>;
}

/** Nest tokens. */
export const MERCHANT_REPOSITORY = Symbol('MERCHANT_REPOSITORY');
export const MERCHANT_MEMBERSHIP_REPOSITORY = Symbol('MERCHANT_MEMBERSHIP_REPOSITORY');

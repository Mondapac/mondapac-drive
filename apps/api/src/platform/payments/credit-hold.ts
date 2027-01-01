import type { MarketContext } from '@mondapac-drive/shared-kernel';

/** Whether a merchant may book now, as billing's credit control answers it (package 105). */
export interface CreditHoldCheck {
  /** True when the merchant's bookings are stopped (a credit hold in force). */
  isHeld(market: MarketContext, merchantId: string): Promise<boolean>;
}

/**
 * The seam between delivery (which books) and billing (which holds credit): billing imports
 * delivery, so delivery cannot import billing. Billing attaches its check at boot; until then,
 * and in a process without billing, nobody is held.
 */
export class CreditHolds implements CreditHoldCheck {
  #check: CreditHoldCheck | undefined;

  attach(check: CreditHoldCheck): void {
    this.#check = check;
  }

  isHeld(market: MarketContext, merchantId: string): Promise<boolean> {
    return this.#check === undefined
      ? Promise.resolve(false)
      : this.#check.isHeld(market, merchantId);
  }
}

export const CREDIT_HOLDS = Symbol('CreditHolds');

import { unitValue } from '../application/payments-support';
import type { MarketContext, MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CreditHoldCheck } from '../../../platform/payments/credit-hold';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  MarketPaymentSettings,
  PaymentSettingsProvider,
  PaymentsRepository,
} from '../application/payments-ports';

/** {@link PaymentSettingsProvider} over the Market configuration in force (panel changes included). */
export class ConfigPaymentSettings implements PaymentSettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): MarketPaymentSettings {
    const market = this.markets.get(marketId);
    return {
      payments: market.payments,
      currency: market.defaultCurrency,
      timezone: market.timezone,
    };
  }
}

/**
 * Billing's answer to delivery's question before a booking (the credit-hold seam of
 * platform/payments): the merchant's account says whether its bookings are stopped. A merchant
 * without an account is never held. Reads in its own read-only unit.
 */
export class RepositoryCreditHolds implements CreditHoldCheck {
  constructor(
    private readonly payments: PaymentsRepository,
    private readonly unitOfWork: UnitOfWork,
  ) {}

  async isHeld(market: MarketContext, merchantId: string): Promise<boolean> {
    const account = await unitValue(
      this.unitOfWork,
      market,
      () => this.payments.accountOf(market, merchantId),
      {
        readOnly: true,
      },
    );
    return account?.held === true;
  }
}

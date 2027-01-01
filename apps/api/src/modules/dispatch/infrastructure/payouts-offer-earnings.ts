import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { EarningsQuote } from '../../payouts';
import type { OfferEarnings, OfferPay, OfferToPrice } from '../application/ports';

/**
 * {@link OfferEarnings} over payouts' public `EarningsQuote`: the same rates and payee profile
 * the earning subscriber uses, asked as the courier who holds the offer.
 */
export class PayoutsOfferEarnings implements OfferEarnings {
  constructor(private readonly quote: Pick<EarningsQuote, 'breakdownForOffer'>) {}

  forOffer(context: CallContext, offer: OfferToPrice): Promise<OfferPay | null> {
    return this.quote.breakdownForOffer(context, offer);
  }
}

import type { Offer } from '../api/schemas';
import { PayParts } from './PayParts';

/** The offer's pay part by part before accepting (handoff 97); nothing from an older API. */
export function OfferPayBreakdown({
  offer,
  locale,
}: {
  readonly offer: Offer;
  readonly locale: string;
}) {
  const parts = offer.earningsBreakdown;
  if (!parts) return null;
  return (
    <PayParts
      testID="offer-pay-breakdown"
      locale={locale}
      parts={[
        { key: 'pay.base', amount: parts.base, always: true },
        { key: 'pay.distance', amount: parts.distance },
        { key: 'pay.coldChain', amount: parts.coldChain },
        { key: 'pay.boost', amount: parts.boost },
        { key: 'pay.tax', amount: parts.tax },
      ]}
    />
  );
}

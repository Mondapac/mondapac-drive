import type { Money } from '@mondapac-drive/shared-kernel';
import type { BookingSummary, DeliveryQuote, MerchantDelivery } from '../../delivery';
import type { WebhookSubscription } from '../../notifications';

// The public API v1's own shapes (package 104), kept apart from the internal state so v1 stays
// stable when the internals change. Amounts are minor units as decimal text plus the currency.
// The merchant never sees a courier's id or the dispatcher's exception flag.

const money = (value: Money) => ({ amount: value.amount.toString(), currency: value.currency });

export function presentQuote(quote: DeliveryQuote) {
  return {
    vehicle: quote.vehicle,
    distanceMetres: quote.distanceMetres,
    distanceEstimated: quote.distanceEstimated,
    total: money(quote.total),
    tax: money(quote.tax),
    breakdown: {
      base: money(quote.breakdown.base),
      distance: money(quote.breakdown.distance),
      coldChain: money(quote.breakdown.coldChain),
      scheduledDiscount: money(quote.breakdown.scheduledDiscount),
      minimumFare: money(quote.breakdown.minimumFare),
      peak: money(quote.breakdown.peak),
      weather: money(quote.breakdown.weather),
      holiday: money(quote.breakdown.holiday),
    },
  };
}

const window = (value: MerchantDelivery['window']) =>
  value === undefined ? null : { start: value.start.toString(), end: value.end.toString() };

/** The proof of a delivered delivery: how it was proved and when; null before. */
export function proofOf(delivery: MerchantDelivery) {
  for (let i = delivery.history.length - 1; i >= 0; i -= 1) {
    const entry = delivery.history[i]!;
    if (entry.type === 'delivered') {
      return {
        method: entry.proof?.kind ?? null,
        deliveredAt: entry.at.toString(),
        attempt: delivery.attempt,
        temperatureCelsius: entry.temperatureCelsius ?? null,
      };
    }
  }
  return null;
}

export function presentDelivery(delivery: MerchantDelivery) {
  return {
    object: 'delivery' as const,
    id: delivery.id,
    number: delivery.number ?? null,
    externalReference: delivery.externalReference,
    status: delivery.status,
    mode: delivery.mode,
    window: window(delivery.window),
    serviceArea: delivery.serviceAreaCode,
    pickup: delivery.pickup,
    dropoff: delivery.dropoff,
    parcel: delivery.parcel,
    quote: presentQuote(delivery.quote),
    attempt: delivery.attempt,
    proof: proofOf(delivery),
    createdAt: delivery.createdAt.toString(),
    // History without courier ids, readings or proof detail: status, event, time and reason.
    history: delivery.history.map((entry) => ({
      status: entry.status,
      event: entry.type,
      at: entry.at.toString(),
      reason: entry.reasonCode ?? null,
    })),
  };
}

export function presentSummary(row: BookingSummary) {
  return {
    object: 'delivery' as const,
    id: row.id,
    number: row.number,
    externalReference: row.externalReference,
    status: row.status,
    mode: row.mode,
    window: window(row.window),
    vehicle: row.vehicle,
    temperature: row.temperature,
    pickupPostcode: row.pickupPostcode,
    dropoffPostcode: row.dropoffPostcode,
    total: money(row.total),
    attempt: row.attempt,
    createdAt: row.createdAt.toString(),
    deliveredAt: row.deliveredAt?.toString() ?? null,
  };
}

export function presentWebhook(subscription: WebhookSubscription) {
  return {
    object: 'webhook_endpoint' as const,
    id: subscription.id,
    url: subscription.url,
    eventTypes: subscription.eventTypes,
    status: subscription.status,
    secretVersion: subscription.secretVersion,
    previousSecretValidUntil: subscription.previousSecretValidUntil?.toString() ?? null,
    createdAt: subscription.createdAt.toString(),
  };
}

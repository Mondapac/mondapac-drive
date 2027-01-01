import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { QUOTE_CREATE } from '../../contracts/permissions';
import { ACCESS_DENIED, merchantOf } from '../deliveries';
import type { DeliveryFailure } from '../failure';
import { quoteOutlook, type QuoteOutlook } from '../../domain/quote-terms';
import type { DeliveryPricing, QuoteDeliveryInput, QuoteDeliveryResult } from '../pricing';

export type { DeliveryFailure, QuoteDeliveryInput, QuoteDeliveryResult };

/** A priced quote and what it tells beside the price (package 109). */
export type QuotedDelivery = QuoteDeliveryResult & { readonly outlook: QuoteOutlook };

export interface QuoteDeliveryDependencies {
  readonly pricing: DeliveryPricing;
  readonly clock: Clock;
}

/**
 * Prices a delivery without booking it, for the merchant of the API key. Rule `permissions
 * [delivery.quote.create]`, which only the merchant role holds. Nothing is stored. The answer
 * carries the quote's expiry and, on demand, its pickup and drop-off ETA (package 109).
 */
export class QuoteDelivery extends UseCase<QuoteDeliveryInput, QuotedDelivery, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.quote-delivery',
    rule: { kind: 'permissions', allOf: [QUOTE_CREATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: QuoteDeliveryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: QuoteDeliveryInput,
  ): Promise<Result<QuotedDelivery, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return err(ACCESS_DENIED);
    const priced = await this.deps.pricing.price(context.market, input, merchantId);
    if (!priced.ok) return priced;
    const { settings, quote } = priced.value;
    const outlook = quoteOutlook(
      settings.quoteTerms,
      input.mode,
      quote.distanceMetres,
      this.deps.clock.now(),
    );
    return ok({ ...priced.value, outlook });
  }
}

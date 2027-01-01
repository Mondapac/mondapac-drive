import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MERCHANT_LINK_ISSUE } from '../../contracts/permissions';
import { issueTrackingLink } from '../../domain/tracking-link';
import { ACCESS_DENIED } from '../callers';
import { deliveryNotTracked, failure, type TrackingFailure } from '../failure';
import type {
  IssueTrackingLinkDependencies,
  OperatorTrackingLink,
} from './issue-tracking-link.use-case';
import type { DeliveryRef } from './delivery-trail.use-case';

/**
 * A merchant's integration issues a recipient tracking link for its delivery (public API v1,
 * package 104), to show in its own order page or mail. Rule `permissions
 * [tracking.merchant-link.issue]`, merchant keys only. Tracking does not know a delivery's
 * merchant: the one caller, merchant-api's `IssueDeliveryTrackingLink`, reads the delivery as
 * the key's merchant (another's answers not found) before it calls this, in the same request.
 * No route of tracking exposes it. A new link each time, valid for the Market's
 * `trackingLinkTtlHours`; refused before tracking starts or once the delivery has ended.
 */
export class IssueMerchantTrackingLink extends UseCase<
  DeliveryRef,
  OperatorTrackingLink,
  TrackingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.issue-merchant-tracking-link',
    rule: { kind: 'permissions', allOf: [MERCHANT_LINK_ISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IssueTrackingLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<OperatorTrackingLink, TrackingFailure>> {
    const { actor, market } = context;
    if (
      actor.kind !== 'authenticated' ||
      (actor.population !== 'merchant' && actor.population !== 'merchant-user')
    ) {
      return Promise.resolve(err(ACCESS_DENIED));
    }
    const { tracking, settings, tokens, unitOfWork, clock } = this.deps;
    const marketSettings = settings.get(market.marketId);
    const page = marketSettings.trackingPageUrl;
    if (page === undefined) {
      return Promise.resolve(err(failure('tracking.page-unknown', 'No tracking page is set')));
    }
    const { token, hash } = tokens.issue();
    const link = issueTrackingLink(marketSettings, input.deliveryId, hash, clock.now());
    return unitOfWork.run(market, async () => {
      const delivery = await tracking.findDelivery(market, input.deliveryId);
      if (delivery === undefined) return err(deliveryNotTracked());
      if (delivery.endedAt !== undefined) {
        return err(failure('tracking.ended', 'The delivery has ended'));
      }
      await tracking.insertLink(market, link);
      return ok({
        url: page.replace('{token}', encodeURIComponent(token)),
        expiresAt: link.expiresAt,
      });
    });
  }
}

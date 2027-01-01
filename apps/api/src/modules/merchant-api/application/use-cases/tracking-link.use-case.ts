import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BOOKING_VIEW, type ViewBooking } from '../../../delivery';
import type { IssueMerchantTrackingLink } from '../../../tracking';

// The recipient tracking link of one of the merchant's deliveries (public API v1, package 104).

export interface TrackingLinkInput {
  readonly deliveryId: Id<'Delivery'>;
}

export interface MerchantTrackingLink {
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
}

export interface TrackingLinkFailure {
  readonly code: string;
  readonly message?: string;
}

/**
 * Issues a recipient tracking link for one of the key's own deliveries. Rule `permissions
 * [delivery.booking.view]`. Reads the delivery as the key's merchant first (delivery's
 * `ViewBooking`: another merchant's answers `delivery.not-found`), then asks tracking for a link
 * (`IssueMerchantTrackingLink`, which cannot check the merchant itself). A new link each time.
 */
export class IssueDeliveryTrackingLink extends UseCase<
  TrackingLinkInput,
  MerchantTrackingLink,
  TrackingLinkFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'merchant-api.issue-delivery-tracking-link',
    rule: { kind: 'permissions', allOf: [BOOKING_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly viewBooking: ViewBooking;
      readonly issueLink: IssueMerchantTrackingLink;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TrackingLinkInput,
  ): Promise<Result<MerchantTrackingLink, TrackingLinkFailure>> {
    const owned = await this.deps.viewBooking.execute(context, { deliveryId: input.deliveryId });
    if (!owned.ok) return err(owned.error);
    const link = await this.deps.issueLink.execute(context, { deliveryId: input.deliveryId });
    if (!link.ok) return err(link.error);
    return ok({ url: link.value.url, expiresAt: link.value.expiresAt });
  }
}

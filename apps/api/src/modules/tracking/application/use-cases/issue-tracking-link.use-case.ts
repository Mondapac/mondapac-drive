import {
  err,
  ok,
  type CallContext,
  type Clock,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { issueTrackingLink } from '../../domain/tracking-link';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { LINK_ISSUE } from '../../contracts/permissions';
import { trackingLinkIssuedAudit } from '../../domain/audit-actions';
import { ACCESS_DENIED, isAdmin, isSystem } from '../callers';
import { deliveryNotTracked, failure, type TrackingFailure } from '../failure';
import type { TrackingRepository, TrackingSettingsProvider, TrackingTokens } from '../ports';
import type { DeliveryRef } from './delivery-trail.use-case';

export interface IssuedTrackingLink {
  /** Shown once: only its hash is stored. */
  readonly token: string;
  readonly expiresAt: Temporal.Instant;
}

export interface IssueTrackingLinkDependencies {
  readonly tracking: TrackingRepository;
  readonly settings: TrackingSettingsProvider;
  readonly tokens: TrackingTokens;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

/**
 * Issues a customer tracking link for a tracked delivery that has not ended: called by the
 * modules that tell the customer about their delivery (notifications, the marketplace adapter),
 * from their jobs and event subscribers. Rule `system`.
 */
export class IssueTrackingLink extends UseCase<DeliveryRef, IssuedTrackingLink, TrackingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.issue-tracking-link',
    rule: { kind: 'system' },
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
  ): Promise<Result<IssuedTrackingLink, TrackingFailure>> {
    if (!isSystem(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { tracking, settings, tokens, unitOfWork, clock } = this.deps;
    // The token is drawn before the unit: the unit's work may run again on a conflict.
    const { token, hash } = tokens.issue();
    const link = issueTrackingLink(
      settings.get(market.marketId),
      input.deliveryId,
      hash,
      clock.now(),
    );
    return unitOfWork.run(market, async () => {
      const delivery = await tracking.findDelivery(market, input.deliveryId);
      if (delivery === undefined) return err(deliveryNotTracked());
      if (delivery.endedAt !== undefined) {
        return err(failure('tracking.ended', 'The delivery has ended'));
      }
      await tracking.insertLink(market, link);
      return ok({ token, expiresAt: link.expiresAt });
    });
  }
}

export interface OperatorTrackingLink {
  /** The recipient page with the token: shown once, only its hash is stored. */
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
}

/**
 * An operator issues a recipient tracking link for a delivery under way, to copy into a call or
 * a message to the recipient (package 64). Rule `permissions [tracking.link.issue]`, admins
 * only. A new link each time, valid for the Market's `trackingLinkTtlHours`; refused once the
 * delivery has ended. Audited (`tracking.link.issued`), without the token.
 */
export class IssueOperatorTrackingLink extends UseCase<
  DeliveryRef,
  OperatorTrackingLink,
  TrackingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.issue-operator-tracking-link',
    rule: { kind: 'permissions', allOf: [LINK_ISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IssueTrackingLinkDependencies & { readonly audit: AuditWriter },
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<OperatorTrackingLink, TrackingFailure>> {
    if (!isAdmin(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { tracking, settings, tokens, unitOfWork, clock, audit } = this.deps;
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
      await audit.record(
        context,
        trackingLinkIssuedAudit.entry(input.deliveryId, { after: { expiresAt: link.expiresAt } }),
      );
      return ok({
        url: page.replace('{token}', encodeURIComponent(token)),
        expiresAt: link.expiresAt,
      });
    });
  }
}

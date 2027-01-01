import { err, ok, type CallContext, type Clock, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { checkLinkOpen } from '../../domain/tracking-link';
import { failure, type TrackingFailure } from '../failure';
import type { TrackingRepository, TrackingTokens } from '../ports';

/**
 * Which delivery an open tracking link names (handoff 90), for the recipient's chat: the token is
 * the credential, as for the tracking page itself. An unknown or malformed token and an expired
 * link answer one refusal, so nothing here is a token oracle. The delivery id stays inside the
 * server.
 */
export class ResolveTrackingLink extends UseCase<
  { readonly token: string },
  { readonly deliveryId: string },
  TrackingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.resolve-tracking-link',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly tracking: TrackingRepository;
      readonly tokens: TrackingTokens;
      readonly unitOfWork: UnitOfWork;
      readonly clock: Clock;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly token: string },
  ): Promise<Result<{ readonly deliveryId: string }, TrackingFailure>> {
    const { market } = context;
    const { tracking, tokens, unitOfWork, clock } = this.deps;
    const unavailable = failure('tracking.link-not-found', 'No such tracking link');
    const hash = tokens.hashOf(input.token);
    if (hash === undefined) return err(unavailable);
    return unitOfWork.run<{ readonly deliveryId: string }, TrackingFailure>(
      market,
      async () => {
        const link = await tracking.findLink(market, hash);
        if (link === undefined || !checkLinkOpen(link, clock.now()).ok) return err(unavailable);
        return ok({ deliveryId: link.deliveryId });
      },
      { readOnly: true },
    );
  }
}

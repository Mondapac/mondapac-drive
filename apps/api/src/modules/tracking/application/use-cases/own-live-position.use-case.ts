import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOCATION_RECORD } from '../../contracts/permissions';
import type { LivePosition } from '../../domain/live-position';
import { ACCESS_DENIED } from '../callers';
import type { TrackingFailure } from '../failure';
import type { LivePositionStore } from '../ports';

/**
 * The calling courier's own latest reported position, or null. Rule `permissions
 * [tracking.location.record]`; the courier is the actor, never a field. For `places`' pin
 * correction. Nothing is logged.
 */
export class OwnLivePosition extends UseCase<
  Record<string, never>,
  LivePosition | null,
  TrackingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.own-live-position',
    rule: { kind: 'permissions', allOf: [LOCATION_RECORD.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly positions: LivePositionStore,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<LivePosition | null, TrackingFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'courier') return err(ACCESS_DENIED);
    return ok((await this.positions.lastKnown(market, actor.accountId)) ?? null);
  }
}

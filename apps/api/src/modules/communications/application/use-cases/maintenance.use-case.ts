import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { conversationOf, syncSession } from '../conversation';
import type { CommunicationsDependencies } from '../dependencies';
import { ACCESS_DENIED, type CommunicationsFailure } from '../failure';

// The system's work: following delivery's status changes and the retention purge.

export interface SyncSessionInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
}

export class SyncMaskingSession extends UseCase<SyncSessionInput, boolean, CommunicationsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.sync-masking-session',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SyncSessionInput,
  ): Promise<Result<boolean, CommunicationsFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    // The delivery's current facts, not the event's: events come late, twice or out of order.
    const found = await conversationOf(deps, market, input.deliveryId);
    const handled = await deps.unitOfWork.runOnce(market, input.delivery, async () =>
      ok(found !== undefined && (await syncSession(deps, market, found)) !== null),
    );
    if (!handled.ok) return handled;
    return ok(handled.value.handled && handled.value.value);
  }
}

export interface Purged {
  readonly messages: number;
  readonly calls: number;
  readonly reports: number;
}

const MAX_PURGE_BATCHES = 100;

export class PurgeCommunications extends UseCase<
  Record<string, never>,
  Purged,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.purge',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<Purged, CommunicationsFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    const { transcriptRetentionDays } = deps.settings.get(market.marketId);
    const now = deps.clock.now();
    const before = now.subtract({ hours: transcriptRetentionDays * 24 });
    const total = { messages: 0, calls: 0, reports: 0 };
    // One unit per batch; a backlog past the bound is taken on by the next run.
    for (let batch = 0; batch < MAX_PURGE_BATCHES; batch += 1) {
      const done = await deps.unitOfWork.run(
        market,
        async () => ok(await deps.repository.purge(market, before, now)),
        { timeoutMs: 30_000 },
      );
      if (!done.ok) return done;
      total.messages += done.value.messages;
      total.calls += done.value.calls;
      total.reports += done.value.reports;
      if (!done.value.more) break;
    }
    return ok(total);
  }
}

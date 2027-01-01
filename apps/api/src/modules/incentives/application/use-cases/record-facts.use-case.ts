import {
  err,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { localMoment } from '../../domain/schedule';
import type { IncentivesDependencies } from '../dependencies';
import { ACCESS_DENIED, type IncentivesFailure } from '../failure';

// The facts campaigns are worked out from (handoff 98), each event handled once through
// incentives.inbox. Recorded even while incentives is off, so a campaign switched on later
// already has its tiers' history. Area, courier and time only: no recipient data.

type Outcome = Promise<Result<void, IncentivesFailure>>;

const isSystem = (context: CallContext) => context.actor.kind === 'system';

export type FactInput =
  | {
      readonly kind: 'delivered';
      readonly deliveryId: string;
      readonly courierId: string;
      readonly at: Temporal.Instant;
    }
  | { readonly kind: 'booked'; readonly deliveryId: string; readonly at: Temporal.Instant }
  | { readonly kind: 'online'; readonly courierId: string; readonly at: Temporal.Instant }
  | { readonly kind: 'offline'; readonly courierId: string; readonly at: Temporal.Instant }
  /** Any other event of a subscription: handled with nothing recorded. */
  | { readonly kind: 'ignored' };

/** Records one fact of another module's event, once. Rule `system`. */
export class RecordFact extends UseCase<
  FactInput & { readonly event: EventDelivery },
  void,
  IncentivesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.record-fact',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: FactInput & { readonly event: EventDelivery },
  ): Outcome {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { facts, settings, outside, unitOfWork, ids, clock } = this.deps;
    const { timeZone } = settings.get(market.marketId);
    // Reads of other modules happen before the unit (no facade call inside it).
    let area: string | undefined;
    if (input.kind === 'delivered' || input.kind === 'booked') {
      area = await outside.areaOf(context, input.deliveryId);
    }
    const sessionId = ids.next<'OnlineSession'>();
    const done = await unitOfWork.runOnce(market, input.event, async () => {
      switch (input.kind) {
        case 'delivered': {
          if (area === undefined) break;
          const moment = localMoment(input.at, timeZone);
          await facts.insertDelivery(market, {
            deliveryId: input.deliveryId,
            courierId: input.courierId,
            serviceAreaCode: area,
            deliveredAt: input.at,
            date: moment.date,
            minute: moment.minute,
            payStatus: 'pending',
            earningMinor: null,
          });
          break;
        }
        case 'booked':
          if (area === undefined) break;
          // A booking older than a day is of no use to the demand map.
          if (clock.now().since(input.at).total('hours') > 24) break;
          await facts.insertBooking(market, {
            deliveryId: input.deliveryId,
            serviceAreaCode: area,
            bookedAt: input.at,
          });
          break;
        case 'online':
          await facts.wentOnline(market, sessionId, input.courierId, input.at);
          break;
        case 'offline':
          await facts.wentOffline(market, input.courierId, input.at);
          break;
        case 'ignored':
          break;
      }
      return ok<void>(undefined);
    });
    return done.ok ? ok<void>(undefined) : done;
  }
}

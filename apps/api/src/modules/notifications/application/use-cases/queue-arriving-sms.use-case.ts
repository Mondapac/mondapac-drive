import {
  err,
  ok,
  type CallContext,
  type Clock,
  type IdGenerator,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { newOutboundMessage } from '../../domain/outbound-message';
import { ACCESS_DENIED, isSystem } from '../callers';
import type { NotificationsFailure } from '../failure';
import type {
  ArrivingDeliveries,
  DeliveryContacts,
  NotificationSettingsProvider,
  OutboundRepository,
  SmsMessage,
} from '../ports';
import { MAX_STORED_REFERENCE } from './record-delivery-change.use-case';

/** The most arriving SMS one sweep queues; the rest wait for the next sweep (30 s later). */
export const MAX_QUEUED_PER_SWEEP = 100;

/** What one sweep did: deliveries whose courier is arriving, and SMS newly queued for them. */
export interface ArrivingSweep {
  readonly arriving: number;
  readonly queued: number;
}

export interface QueueArrivingSmsDependencies {
  readonly arriving: ArrivingDeliveries;
  readonly contacts: DeliveryContacts;
  readonly outbound: OutboundRepository;
  readonly settings: NotificationSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Queues the recipient's "courier arriving" SMS (the `notifications.arriving-sweep` job, rule
 * `system`): when the Market turns it on (`notifications.sms.arriving.enabled`), asks tracking
 * which picked-up deliveries have their courier within the Market's `radiusMetres` of the
 * drop-off, and queues an `arriving` SMS for each that has none yet. The unique key (market,
 * delivery, kind) keeps it to one per delivery, also when two sweeps race; no delivery event
 * stands behind it, so its event id is a new id of the sweep. The merchant's reference is read
 * from the delivery module, outside any unit; an unknown delivery is skipped. The SMS job sends
 * it in the recipient's language like every other.
 */
export class QueueArrivingSms extends UseCase<
  Record<string, never>,
  ArrivingSweep,
  NotificationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.queue-arriving-sms',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: QueueArrivingSmsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ArrivingSweep, NotificationsFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { arriving, contacts, outbound, settings, unitOfWork, ids, clock } = this.deps;
    const rule = settings.get(market.marketId).sms.arriving;
    if (!rule.enabled) return ok({ arriving: 0, queued: 0 });
    const found = await arriving.within(context, rule.radiusMetres);
    if (found.length === 0) return ok({ arriving: 0, queued: 0 });
    const known = await unitOfWork.run(market, async () =>
      ok(await outbound.deliveriesWithSms(market, 'arriving', found)),
    );
    if (!known.ok) return known;
    const fresh = found
      .filter((deliveryId) => !known.value.has(deliveryId))
      .slice(0, MAX_QUEUED_PER_SWEEP);
    const references = await Promise.all(
      fresh.map(async (deliveryId) => ({
        deliveryId,
        reference: await contacts.referenceOf(context, deliveryId),
      })),
    );
    const queued = await unitOfWork.run(market, async () => {
      const now = clock.now();
      let count = 0;
      for (const { deliveryId, reference } of references) {
        if (reference === undefined) continue;
        const message: SmsMessage = {
          ...newOutboundMessage(now),
          id: ids.next<'SmsMessage'>(),
          deliveryId,
          kind: 'arriving',
          eventId: ids.next<'ArrivingSweep'>(),
          reference: (reference.shownReference ?? reference.externalReference).slice(
            0,
            MAX_STORED_REFERENCE,
          ),
          providerMessageId: null,
          createdAt: now,
        };
        count += await outbound.insertSms(market, message);
      }
      return ok(count);
    });
    if (!queued.ok) return queued;
    return ok({ arriving: found.length, queued: queued.value });
  }
}

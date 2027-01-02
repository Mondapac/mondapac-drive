import { INCIDENT_CLOSED, INCIDENT_OPENED, INCIDENT_RESOLVED } from '../../../incidents';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { RecordDeliveryChange } from '../../application/use-cases/record-delivery-change.use-case';

/** The subscriber names: also the `handler` of `notifications.inbox`. */
export const INCIDENT_OPENED_SUBSCRIBER = 'notifications.incident-opened';
export const INCIDENT_RESOLVED_SUBSCRIBER = 'notifications.incident-resolved';
export const INCIDENT_CLOSED_SUBSCRIBER = 'notifications.incident-closed';

/**
 * Notifications' subscriptions to incidents (handoff 92): an incident of a delivery goes to the
 * merchant's endpoints that want `delivery.incident.*`, with the incident's id, type and outcome
 * codes (never its text). `status` is the incident's status in upper case. An incident without a
 * delivery (an accident between jobs) has no merchant and is acknowledged. No SMS.
 */
export function incidentChangeSubscriptions(
  record: RecordDeliveryChange,
): RegisteredSubscription[] {
  const refused = (name: string, code: string) => new Error(`${name} refused: ${code}`);
  return [
    subscription({
      name: INCIDENT_OPENED_SUBSCRIBER,
      event: INCIDENT_OPENED,
      async handle(event, delivery, context) {
        const { deliveryId, incidentId, type } = event.payload;
        if (deliveryId === null) return;
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          type: 'delivery.incident.opened',
          occurredAt: event.occurredAt,
          deliveryId,
          status: 'OPEN',
          incident: { id: incidentId, type },
        });
        if (!result.ok) throw refused(INCIDENT_OPENED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: INCIDENT_RESOLVED_SUBSCRIBER,
      event: INCIDENT_RESOLVED,
      async handle(event, delivery, context) {
        const { deliveryId, incidentId, type, resolution } = event.payload;
        if (deliveryId === null) return;
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          type: 'delivery.incident.resolved',
          occurredAt: event.occurredAt,
          deliveryId,
          status: 'RESOLVED',
          incident: { id: incidentId, type, resolution },
        });
        if (!result.ok) throw refused(INCIDENT_RESOLVED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: INCIDENT_CLOSED_SUBSCRIBER,
      event: INCIDENT_CLOSED,
      async handle(event, delivery, context) {
        const { deliveryId, incidentId, type } = event.payload;
        if (deliveryId === null) return;
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          type: 'delivery.incident.closed',
          occurredAt: event.occurredAt,
          deliveryId,
          status: 'CLOSED',
          incident: { id: incidentId, type },
        });
        if (!result.ok) throw refused(INCIDENT_CLOSED_SUBSCRIBER, result.error.code);
      },
    }),
  ];
}

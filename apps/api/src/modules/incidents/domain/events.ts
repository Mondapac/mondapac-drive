import {
  defineEvent,
  eventField,
  type Id,
  type PendingEvent,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import {
  INCIDENT_SOURCES,
  INCIDENT_TYPES,
  RESOLUTIONS,
  type Credit,
  type Incident,
} from './incident';

// The facts incidents publishes through its outbox (handoff 92): ids and codes, and the amount of
// an approved credit, which billing books as a credit line. Notifications sends the opened,
// resolved and closed facts to the merchant as `delivery.incident.*` webhooks.

const INCIDENT_FACTS = {
  incidentId: eventField.id(),
  type: eventField.enumOf(INCIDENT_TYPES),
  deliveryId: eventField.optional(eventField.id()),
  merchantId: eventField.optional(eventField.id()),
};

/** An incident was reported. */
export const INCIDENT_OPENED = defineEvent({
  type: 'incidents.incident-opened.v1',
  aggregateType: 'incident',
  payload: { ...INCIDENT_FACTS, source: eventField.enumOf(INCIDENT_SOURCES) },
});

/** An incident was resolved, with or without a credit to the merchant. */
export const INCIDENT_RESOLVED = defineEvent({
  type: 'incidents.incident-resolved.v1',
  aggregateType: 'incident',
  payload: { ...INCIDENT_FACTS, resolution: eventField.enumOf(RESOLUTIONS) },
});

/** An incident was closed: nothing more happens to it. */
export const INCIDENT_CLOSED = defineEvent({
  type: 'incidents.incident-closed.v1',
  aggregateType: 'incident',
  payload: INCIDENT_FACTS,
});

/**
 * A credit to the merchant was approved (by one admin at or below the Market's threshold, by a
 * second above it). Billing books it once, as a credit line of the delivery, under `creditId`.
 */
export const INCIDENT_CREDIT_APPROVED = defineEvent({
  type: 'incidents.credit-approved.v1',
  aggregateType: 'incident-credit',
  payload: {
    creditId: eventField.id(),
    incidentId: eventField.id(),
    deliveryId: eventField.id(),
    merchantId: eventField.id(),
    /** Minor units of the Market's currency, above zero. */
    amount: eventField.integer(),
  },
});

export const INCIDENTS_EVENTS = [
  INCIDENT_OPENED,
  INCIDENT_RESOLVED,
  INCIDENT_CLOSED,
  INCIDENT_CREDIT_APPROVED,
] as const;

function factsOf(incident: Incident) {
  return {
    incidentId: incident.id as Id,
    type: incident.type,
    deliveryId: (incident.delivery?.deliveryId ?? null) as Id | null,
    merchantId: (incident.delivery?.merchantId ?? null) as Id | null,
  };
}

const envelope = (incident: Incident, at: Temporal.Instant) => ({
  aggregateId: incident.id as Id,
  aggregateVersion: incident.version,
  occurredAt: at,
});

export function incidentOpenedEvent(incident: Incident): PendingEvent {
  return INCIDENT_OPENED.record({
    ...envelope(incident, incident.reportedAt),
    payload: { ...factsOf(incident), source: incident.source },
  });
}

export function incidentResolvedEvent(incident: Incident): PendingEvent {
  return INCIDENT_RESOLVED.record({
    ...envelope(incident, incident.updatedAt),
    payload: { ...factsOf(incident), resolution: incident.resolution ?? 'no-credit' },
  });
}

export function incidentClosedEvent(incident: Incident): PendingEvent {
  return INCIDENT_CLOSED.record({
    ...envelope(incident, incident.updatedAt),
    payload: factsOf(incident),
  });
}

/** The event of an approved credit; its own aggregate (the credit), version 1. */
export function creditApprovedEvent(incident: Incident, credit: Credit): PendingEvent {
  const delivery = incident.delivery;
  if (delivery === null || credit.status !== 'approved') {
    throw new Error('an approved credit of a delivery');
  }
  return INCIDENT_CREDIT_APPROVED.record({
    aggregateId: credit.id as Id,
    aggregateVersion: 1,
    occurredAt: credit.decidedAt ?? incident.updatedAt,
    payload: {
      creditId: credit.id as Id,
      incidentId: incident.id,
      deliveryId: delivery.deliveryId as Id,
      merchantId: delivery.merchantId as Id,
      amount: Number(credit.amount),
    },
  });
}

// The only entry point other code may import from this module (marketplace ADR-0008 decision 6).
export { IncidentsModule } from './incidents.module';
// For notifications (handoff 92): the incident facts it sends to merchants as webhooks.
export { INCIDENT_CLOSED, INCIDENT_OPENED, INCIDENT_RESOLVED } from './domain/events';

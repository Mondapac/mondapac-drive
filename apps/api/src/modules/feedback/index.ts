// The only entry point other code may import from this module (marketplace ADR-0008 decision 6).
export { FeedbackModule } from './feedback.module';
// For notifications (the `delivery.recipient-request` webhook) and incidents (handoff 92).
export { PROBLEM_REPORTED, RECIPIENT_REQUEST_MADE } from './domain/events';

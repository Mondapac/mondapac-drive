// The only entry point other code may import from this module (marketplace ADR-0008 decision 6).
// Delivery and dispatch report progress with TrackDelivery; notifications issue customer links
// with IssueTrackingLink and find the deliveries whose courier nears the drop-off with
// FindArrivingDeliveries. Dispatch's ungated CourierPositions is in
// contracts/courier-positions.contract.ts, which only dispatch may import (L2 of 06b).
export { TrackingModule } from './tracking.module';
export { TrackDelivery } from './application/use-cases/track-delivery.use-case';
export type { TrackDeliveryInput } from './application/use-cases/track-delivery.use-case';
export { IssueTrackingLink } from './application/use-cases/issue-tracking-link.use-case';
export type { IssuedTrackingLink } from './application/use-cases/issue-tracking-link.use-case';
export { FindArrivingDeliveries } from './application/use-cases/find-arriving-deliveries.use-case';
export type { ArrivingDeliveries } from './application/use-cases/find-arriving-deliveries.use-case';
export type { NearbyQuery } from './application/use-cases/view-courier-positions.use-case';
export type { LivePosition, NearbyCourier } from './domain/live-position';
// Places (package 94) reads, as the system actor, where running couriers are (geofence
// arrival) and where one was at a handover (learned pins).
export { FindStopPresence } from './application/use-cases/stop-presence.use-case';
export type { StopPresence } from './application/use-cases/stop-presence.use-case';
export { PositionAtTime } from './application/use-cases/position-at-time.use-case';
export type { PastPosition } from './application/use-cases/position-at-time.use-case';
export { OwnLivePosition } from './application/use-cases/own-live-position.use-case';
// Integrity's read of a delivered delivery's trail (handoff 99, rule `system`).
export { DeliveryTrailForReview } from './application/use-cases/delivery-trail-for-review.use-case';
export type { Breadcrumb } from './domain/breadcrumb';
export { ResolveTrackingLink } from './application/use-cases/resolve-tracking-link.use-case';
export { IssueMerchantTrackingLink } from './application/use-cases/merchant-tracking-link.use-case';

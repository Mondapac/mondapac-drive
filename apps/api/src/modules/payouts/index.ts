// The only entry point other code may import from this module (marketplace ADR-0008 decision 6).
export { PayoutsModule } from './payouts.module';
// For the operations panel's notifications: a payout line was transferred, or failed.
export { payoutLineFailed, payoutLineTransferred } from './domain/events';
// For dispatch's courier offer: what the courier will earn for the offered delivery.
export { EarningsQuote } from './application/use-cases/quote-offer-earning.use-case';
export type { OfferToQuote } from './application/use-cases/quote-offer-earning.use-case';
// For reporting (package 71): what a delivered delivery cost in courier pay.
export { DeliveryCourierCost } from './application/use-cases/delivery-courier-cost.use-case';
// For the agent hub (driver recruiting): a contractor's pay for a delivery, and whether a
// courier has been paid for any delivery yet.
export { DriverEarnings } from './application/use-cases/driver-earnings.use-case';
export type { DeliveryPay } from './application/use-cases/driver-earnings.use-case';
// For incidents (handoff 92): an admin's adjustment of a courier's balance for an incident,
// under payouts' own protected key (never automatic).
export { RecordAdjustment } from './application/use-cases/record-adjustment.use-case';
export type { AdjustmentInput } from './application/use-cases/record-adjustment.use-case';

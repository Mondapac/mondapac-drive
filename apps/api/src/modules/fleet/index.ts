// The only entry point other code may import from this module (marketplace ADR-0008 decision 6).
export { FleetModule } from './fleet.module';
// For dispatch (work package 07): who can take a job now, and the events of the courier pool.
export { FleetDirectory } from './application/use-cases/find-eligible-couriers.use-case';
export type {
  AvailableFleetCourier,
  AvailableFleetVehicle,
  EligibleCourierQuery,
  PayeeProfile,
} from './application/use-cases/find-eligible-couriers.use-case';
export { MAX_PAYEE_PROFILES } from './application/use-cases/find-eligible-couriers.use-case';
export { courierSuspended, courierWentOffline, courierWentOnline } from './domain/events';
// For dispatch's smart ranking (handoff 80): acceptance, on-time and deliveries today.
export { CourierRankingFacts } from './application/use-cases/courier-ranking-facts.use-case';
export type { RankingFacts } from './application/use-cases/courier-ranking-facts.use-case';
// For forecasting (handoff 100): planned shifts by area and time, and open-shift eligibility.
export { ShiftCoverage } from './application/use-cases/shift-coverage.use-case';
export type { PlannedSpan } from './application/use-cases/shift-coverage.use-case';

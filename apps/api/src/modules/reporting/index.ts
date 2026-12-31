// The only entry point other code may import from this module (marketplace ADR-0008 decision 6).
export { ReportingModule } from './reporting.module';
// For incidents (handoff 92): delivery counts of a period, in all, by seller and by courier.
export { DeliveryVolumes } from './application/use-cases/delivery-volumes.use-case';
export type { DeliveryVolumes as DeliveryVolumeCounts } from './application/ports';

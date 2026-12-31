// The only entry point other code may import from this module (marketplace ADR-0008 decision 6).
// Dispatch reads a job's safety (unsafe zones, couriers' avoided places) with ReadDispatchSafety;
// notifications reads the night drop-off reminder with ReadNightDropText.
export { SafetyModule } from './safety.module';
export {
  ReadDispatchSafety,
  ReadNightDropText,
} from './application/use-cases/system-safety.use-case';
export type {
  DispatchSafety,
  DispatchSafetyInput,
} from './application/use-cases/system-safety.use-case';

import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  CourierDeliveries,
  OnCallNotifier,
  SafetySettingsProvider,
  SafetyStore,
} from './ports';

/** The ports every safety use case is built with; a use case reads only the ones it needs. */
export interface SafetyDependencies {
  readonly store: SafetyStore;
  readonly deliveries: CourierDeliveries;
  readonly settings: SafetySettingsProvider;
  readonly notifier: OnCallNotifier;
  /** The Market's service area codes (for zones). */
  readonly areas: (marketId: string) => readonly string[];
  readonly unitOfWork: UnitOfWork;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

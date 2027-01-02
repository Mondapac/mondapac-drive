import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  DeliveryDropoffs,
  DeliveryTrails,
  IntegrityKeys,
  IntegrityRepository,
  IntegritySettingsProvider,
} from './ports';

/** Every port integrity's use cases use. */
export interface IntegrityDependencies {
  readonly store: IntegrityRepository;
  readonly keys: IntegrityKeys;
  readonly dropoffs: DeliveryDropoffs;
  readonly trails: DeliveryTrails;
  readonly settings: IntegritySettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

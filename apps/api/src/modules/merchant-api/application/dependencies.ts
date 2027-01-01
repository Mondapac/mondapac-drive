import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  IdempotencyStore,
  KeyProfileRepository,
  KeyRequestCounter,
  MerchantApiSettingsProvider,
} from './ports';

/** Every port of the merchant-api use cases. */
export interface MerchantApiDependencies {
  readonly profiles: KeyProfileRepository;
  readonly idempotency: IdempotencyStore;
  readonly settings: MerchantApiSettingsProvider;
  readonly counter: KeyRequestCounter;
  readonly unitOfWork: UnitOfWork;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  BillingSettingsProvider,
  DeliveryFees,
  FeeLineRepository,
  StatementRepository,
} from './ports';

/** The ports every billing use case is built with; a use case reads only the ones it needs. */
export interface BillingDependencies {
  readonly lines: FeeLineRepository;
  readonly statements: StatementRepository;
  readonly deliveries: DeliveryFees;
  readonly settings: BillingSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

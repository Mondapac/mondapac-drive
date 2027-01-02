import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  CourierAdjuster,
  CreditRoomRead,
  DeliveryLookup,
  IncidentRepository,
  IncidentSettingsProvider,
  VolumeRead,
} from './ports';

/** The ports every incidents use case is built with; a use case reads only the ones it needs. */
export interface IncidentsDependencies {
  readonly incidents: IncidentRepository;
  readonly deliveries: DeliveryLookup;
  readonly creditRoom: CreditRoomRead;
  readonly adjuster: CourierAdjuster;
  readonly volumes: VolumeRead;
  readonly settings: IncidentSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

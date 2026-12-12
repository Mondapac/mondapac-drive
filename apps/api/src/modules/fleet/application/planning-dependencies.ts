import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  CourierMessageRepository,
  CourierRepository,
  FleetRulesProvider,
  PerformanceReads,
  ShiftPlanRepository,
} from './ports';

/** What the shift-plan, performance and message use cases work with (handoff 66). */
export interface PlanningDependencies {
  readonly couriers: CourierRepository;
  readonly rules: FleetRulesProvider;
  readonly plans: ShiftPlanRepository;
  readonly reads: PerformanceReads;
  readonly messages: CourierMessageRepository;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

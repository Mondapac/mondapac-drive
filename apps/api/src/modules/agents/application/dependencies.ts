import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  AgentAccounts,
  AgentRepository,
  AgentsSettingsProvider,
  CodeRepository,
  CodeSecrets,
  CommissionRepository,
  ConversationRepository,
  ReferralRepository,
  DriverEarnings,
  AgentPayoutGateway,
  SubjectLimiter,
} from './ports';

/** Everything an agent-hub use case may use; each use case takes the whole set. */
export interface AgentsDependencies {
  readonly agents: AgentRepository;
  readonly codes: CodeRepository;
  readonly referrals: ReferralRepository;
  readonly commissions: CommissionRepository;
  readonly conversations: ConversationRepository;
  readonly secrets: CodeSecrets;
  readonly earnings: DriverEarnings;
  readonly gateway: AgentPayoutGateway;
  readonly limiter: SubjectLimiter;
  readonly accounts: AgentAccounts;
  readonly settings: AgentsSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

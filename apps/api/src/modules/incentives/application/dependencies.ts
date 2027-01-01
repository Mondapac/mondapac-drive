import type { CallContext, Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  AwardStore,
  CampaignRepository,
  FactStore,
  IncentivesSettingsProvider,
  OutsideReads,
  TierStore,
} from './ports';

/** What incentives' use cases work with (handoff 98); each takes the whole set. */
export interface IncentivesDependencies {
  readonly campaigns: CampaignRepository;
  readonly awards: AwardStore;
  readonly facts: FactStore;
  readonly tiers: TierStore;
  readonly settings: IncentivesSettingsProvider;
  readonly outside: OutsideReads;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export const adminOf = (context: CallContext): string | undefined =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin'
    ? context.actor.accountId
    : undefined;

export const courierOf = (context: CallContext): string | undefined =>
  context.actor.kind === 'authenticated' && context.actor.population === 'courier'
    ? context.actor.accountId
    : undefined;

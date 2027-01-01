import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { IdentityModule } from '../identity';
import { PayoutsModule } from '../payouts';
import type { AgentsDependencies } from './application/dependencies';
import {
  AGENT_ACCOUNTS,
  AGENT_REPOSITORY,
  AGENTS_SETTINGS,
  CODE_REPOSITORY,
  CODE_SECRETS,
  COMMISSION_REPOSITORY,
  CONVERSATION_REPOSITORY,
  AGENT_PAYOUT_GATEWAY,
  DRIVER_EARNINGS,
  REFERRAL_REPOSITORY,
  SUBJECT_LIMITER,
  type AgentAccounts,
  type AgentPayoutGateway,
  type DriverEarnings,
  type SubjectLimiter,
  type AgentRepository,
  type AgentsSettingsProvider,
  type CodeRepository,
  type CodeSecrets,
  type CommissionRepository,
  type ConversationRepository,
  type ReferralRepository,
} from './application/ports';
import {
  ChangeAgentStatus,
  GetAgent,
  ListAgents,
  SetRate,
} from './application/use-cases/agents-admin.use-case';
import { IssueCode, ListCodes, RevokeCode } from './application/use-cases/codes.use-case';
import {
  AcknowledgeFlag,
  AdminGetThread,
  AdminListFlags,
  AdminListMessages,
  AdminListThreads,
  AdminPostMessage,
  AdminRaiseFlag,
  AdminStartThread,
  MyFlags,
  MyMessages,
  MyPostMessage,
  MyRaiseFlag,
  MyStartThread,
  MyThread,
  MyThreads,
  ResolveFlag,
} from './application/use-cases/conversation.use-case';
import { RecordDriverDelivery } from './application/use-cases/driver-deliveries.use-case';
import { DriverReferralFacts } from './application/use-cases/driver-referral-facts.use-case';
import { JoinAsAgent, RedeemCode } from './application/use-cases/join.use-case';
import {
  MyAgent,
  MyDrivers,
  MyEarnings,
  MyLines,
  MyPayoutAccount,
  MyPayoutOnboardingLink,
  MyStatement,
  MyStatements,
} from './application/use-cases/me.use-case';
import {
  CreateReferral,
  EndReferral,
  GetCourierReferral,
  LinkCourierReferral,
  ListReferrals,
  ReassignReferral,
} from './application/use-cases/referrals.use-case';
import {
  ApproveStatement,
  ClosePeriod,
  GetStatement,
  ListStatements,
  PayStatement,
} from './application/use-cases/statements.use-case';
import { AGENTS_PERMISSIONS } from './contracts/permissions';
import { AGENTS_AUDIT_ACTIONS } from './domain/audit-actions';
import { AGENTS_EVENTS } from './domain/events';
import { agentsProviders } from './infrastructure/agents-providers';
import { AdminAgentsController } from './presentation/admin-agents.controller';
import { AdminConversationController } from './presentation/admin-conversation.controller';
import { AgentConversationController } from './presentation/agent-conversation.controller';
import { AgentPortalController } from './presentation/agent-portal.controller';
import { CourierReferralController } from './presentation/courier-referral.controller';
import { driverDeliverySubscriptions } from './presentation/subscribers/driver-delivery.subscriptions';

/** The ports of {@link AgentsDependencies}, in the order the factory receives them. */
const DEPENDENCY_TOKENS = [
  AGENT_REPOSITORY,
  CODE_REPOSITORY,
  REFERRAL_REPOSITORY,
  COMMISSION_REPOSITORY,
  CONVERSATION_REPOSITORY,
  CODE_SECRETS,
  DRIVER_EARNINGS,
  AGENT_PAYOUT_GATEWAY,
  SUBJECT_LIMITER,
  AGENT_ACCOUNTS,
  AGENTS_SETTINGS,
  UNIT_OF_WORK,
  OUTBOX_WRITER,
  AUDIT_WRITER,
  CLOCK,
  ID_GENERATOR,
];

/** The provider of one use case: the gate and every agents port. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: AgentsDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...DEPENDENCY_TOKENS],
    useFactory: (
      gate: UseCaseGate,
      agents: AgentRepository,
      codes: CodeRepository,
      referrals: ReferralRepository,
      commissions: CommissionRepository,
      conversations: ConversationRepository,
      secrets: CodeSecrets,
      earnings: DriverEarnings,
      gateway: AgentPayoutGateway,
      limiter: SubjectLimiter,
      accounts: AgentAccounts,
      settings: AgentsSettingsProvider,
      unitOfWork: UnitOfWork,
      outbox: OutboxWriter,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) =>
      new type(gate, {
        agents,
        codes,
        referrals,
        commissions,
        conversations,
        secrets,
        earnings,
        gateway,
        limiter,
        accounts,
        settings,
        unitOfWork,
        outbox,
        audit,
        clock,
        ids,
      }),
  };
}

/**
 * The agent hub (handoff 56), repurposed on 2026-12-13 for agents who recruit drivers: agents
 * join with a single-use verification code a master admin issued for their email or phone, and
 * get a referral code that drivers type in the courier app while signing up (an admin can also
 * link a driver). Each paid delivery of a recruited contractor driver is counted (delivery's
 * DELIVERED status change, the pay read from payouts); the qualifying delivery opens a window
 * of Market `agents.commissionMonths` in which every delivery earns the agent a share (basis
 * points) of what the driver earned. Closing a month gathers the lines into statements; an
 * admin approves one and it is paid at once by a Stripe Connect transfer to the agent.
 */
@Module({
  imports: [IdentityModule, PayoutsModule],
  controllers: [
    AgentPortalController,
    AgentConversationController,
    AdminAgentsController,
    AdminConversationController,
    CourierReferralController,
  ],
  providers: [
    registerPermissions('agents', AGENTS_PERMISSIONS),
    registerEvents('agents', AGENTS_EVENTS),
    registerAuditActions('agents', AGENTS_AUDIT_ACTIONS),
    PersistenceModule.outboxWriterFor('agents'),
    PersistenceModule.auditWriterFor('agents'),
    ...agentsProviders,
    useCase(JoinAsAgent),
    // For incentives (handoff 98): when referred drivers' referrals started.
    useCase(DriverReferralFacts),
    useCase(RedeemCode),
    useCase(MyAgent),
    useCase(MyDrivers),
    useCase(MyPayoutAccount),
    useCase(MyPayoutOnboardingLink),
    useCase(MyEarnings),
    useCase(MyStatements),
    useCase(MyStatement),
    useCase(MyLines),
    useCase(ListAgents),
    useCase(GetAgent),
    useCase(SetRate),
    useCase(ChangeAgentStatus),
    useCase(IssueCode),
    useCase(ListCodes),
    useCase(RevokeCode),
    useCase(CreateReferral),
    useCase(ReassignReferral),
    useCase(EndReferral),
    useCase(ListReferrals),
    useCase(GetCourierReferral),
    useCase(LinkCourierReferral),
    useCase(RecordDriverDelivery),
    useCase(ClosePeriod),
    useCase(ApproveStatement),
    useCase(PayStatement),
    useCase(ListStatements),
    useCase(GetStatement),
    useCase(AdminListThreads),
    useCase(AdminStartThread),
    useCase(AdminGetThread),
    useCase(AdminListMessages),
    useCase(AdminPostMessage),
    useCase(AdminRaiseFlag),
    useCase(AdminListFlags),
    useCase(AcknowledgeFlag),
    useCase(ResolveFlag),
    useCase(MyThreads),
    useCase(MyStartThread),
    useCase(MyThread),
    useCase(MyMessages),
    useCase(MyPostMessage),
    useCase(MyRaiseFlag),
    useCase(MyFlags),
    registerSubscriptionsFrom('agents', [RecordDriverDelivery], (record: RecordDriverDelivery) =>
      driverDeliverySubscriptions(record),
    ),
  ],
  exports: [DriverReferralFacts],
})
export class AgentsModule {}

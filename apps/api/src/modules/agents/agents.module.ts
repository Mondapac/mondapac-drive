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
import { IdentityModule } from '../identity';
import type { AgentsDependencies } from './application/dependencies';
import {
  AGENT_ACCOUNTS,
  AGENT_REPOSITORY,
  AGENTS_SETTINGS,
  CODE_REPOSITORY,
  CODE_SECRETS,
  COMMISSION_REPOSITORY,
  CONVERSATION_REPOSITORY,
  REFERRAL_REPOSITORY,
  SALES_WEBHOOK_VERIFIER,
  type AgentAccounts,
  type AgentRepository,
  type AgentsSettingsProvider,
  type CodeRepository,
  type CodeSecrets,
  type CommissionRepository,
  type ConversationRepository,
  type ReferralRepository,
  type SalesWebhookVerifier,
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
import { JoinAsAgent, RedeemCode } from './application/use-cases/join.use-case';
import {
  MyAgent,
  MyEarnings,
  MyLines,
  MyShops,
  MyStatement,
  MyStatements,
} from './application/use-cases/me.use-case';
import {
  CreateReferral,
  EndReferral,
  ListReferrals,
  ReassignReferral,
} from './application/use-cases/referrals.use-case';
import { ImportNetSales, ReceiveNetSale } from './application/use-cases/sales.use-case';
import {
  ClosePeriod,
  GetStatement,
  ListStatements,
  SettleStatement,
} from './application/use-cases/statements.use-case';
import { AGENTS_PERMISSIONS } from './contracts/permissions';
import { AGENTS_AUDIT_ACTIONS } from './domain/audit-actions';
import { AGENTS_EVENTS } from './domain/events';
import { agentsProviders } from './infrastructure/agents-providers';
import { AdminAgentsController } from './presentation/admin-agents.controller';
import { AdminConversationController } from './presentation/admin-conversation.controller';
import { AgentConversationController } from './presentation/agent-conversation.controller';
import { AgentPortalController } from './presentation/agent-portal.controller';
import { NetSalesWebhookController } from './presentation/net-sales-webhook.controller';

/** The ports of {@link AgentsDependencies}, in the order the factory receives them. */
const DEPENDENCY_TOKENS = [
  AGENT_REPOSITORY,
  CODE_REPOSITORY,
  REFERRAL_REPOSITORY,
  COMMISSION_REPOSITORY,
  CONVERSATION_REPOSITORY,
  CODE_SECRETS,
  SALES_WEBHOOK_VERIFIER,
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
      webhook: SalesWebhookVerifier,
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
        webhook,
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
 * The agent (marketer) hub (handoff 56): agents join with a single-use verification code a
 * master admin issued for their email or phone, are referred shops (one active agent per
 * shop), and earn an admin-set share (basis points) of those shops' net sales. Net sales come
 * from the marketplace's signed webhook or an admin CSV import; each fact for a referred shop
 * accrues one commission line at the rate in force when the sale occurred. Closing a month
 * gathers the lines into statements that admins approve and mark paid; the money moves
 * outside Drive (payouts is not edited: it can follow `agents.statement-approved.v1`).
 */
@Module({
  imports: [IdentityModule],
  controllers: [
    AgentPortalController,
    AgentConversationController,
    AdminAgentsController,
    AdminConversationController,
    NetSalesWebhookController,
  ],
  providers: [
    registerPermissions('agents', AGENTS_PERMISSIONS),
    registerEvents('agents', AGENTS_EVENTS),
    registerAuditActions('agents', AGENTS_AUDIT_ACTIONS),
    PersistenceModule.outboxWriterFor('agents'),
    PersistenceModule.auditWriterFor('agents'),
    ...agentsProviders,
    useCase(JoinAsAgent),
    useCase(RedeemCode),
    useCase(MyAgent),
    useCase(MyShops),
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
    useCase(ReceiveNetSale),
    useCase(ImportNetSales),
    useCase(ClosePeriod),
    useCase(SettleStatement),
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
  ],
})
export class AgentsModule {}

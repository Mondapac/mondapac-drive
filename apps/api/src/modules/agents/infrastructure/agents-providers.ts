import type { Provider } from '@nestjs/common';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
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
} from '../application/ports';
import {
  agentsKey,
  HmacCodeSecrets,
  HmacSalesWebhookVerifier,
  salesWebhookSecret,
} from './agents-secrets';
import { ConfigAgentsSettingsProvider } from './config-agents-settings.provider';
import { IdentityAgentAccounts } from './identity-agent-accounts';
import {
  PrismaAgentRepository,
  PrismaCodeRepository,
  PrismaCommissionRepository,
  PrismaReferralRepository,
} from './prisma-agents.repositories';
import { PrismaConversationRepository } from './prisma-conversation.repository';

/** The implementations of the agent hub's ports. Only infrastructure/ reaches persistence. */
export const agentsProviders: Provider[] = [
  {
    provide: AGENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaAgentRepository(prisma),
  },
  {
    provide: CODE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCodeRepository(prisma),
  },
  {
    provide: REFERRAL_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaReferralRepository(prisma),
  },
  {
    provide: COMMISSION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCommissionRepository(prisma),
  },
  {
    provide: CONVERSATION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaConversationRepository(prisma),
  },
  {
    provide: CODE_SECRETS,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig) => new HmacCodeSecrets(agentsKey(process.env, config)),
  },
  {
    provide: SALES_WEBHOOK_VERIFIER,
    useFactory: () => new HmacSalesWebhookVerifier(salesWebhookSecret(process.env)),
  },
  {
    provide: AGENT_ACCOUNTS,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade) => new IdentityAgentAccounts(identity),
  },
  {
    provide: AGENTS_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigAgentsSettingsProvider(markets),
  },
];

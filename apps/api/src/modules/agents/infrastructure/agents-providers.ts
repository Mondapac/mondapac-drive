import type { Provider } from '@nestjs/common';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { DriverEarnings } from '../../payouts';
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
} from '../application/ports';
import { agentsKey, HmacCodeSecrets } from './agents-secrets';
import { PayoutsDriverEarningsAdapter } from './payouts-driver-earnings';
import {
  DisabledAgentPayoutGateway,
  StripeAgentPayoutGateway,
} from './stripe-agent-payout-gateway';
import { PlatformSubjectLimiter } from './subject-limiter';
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
  SubjectRateLimits,
  {
    provide: SUBJECT_LIMITER,
    inject: [SubjectRateLimits],
    useFactory: (limits: SubjectRateLimits) => new PlatformSubjectLimiter(limits),
  },
  {
    provide: DRIVER_EARNINGS,
    inject: [DriverEarnings],
    useFactory: (payouts: DriverEarnings) => new PayoutsDriverEarningsAdapter(payouts),
  },
  // The same Stripe key as payouts; without one, agents cannot be paid (and say so).
  {
    provide: AGENT_PAYOUT_GATEWAY,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig) =>
      config.paymentProvider === null
        ? new DisabledAgentPayoutGateway()
        : new StripeAgentPayoutGateway(config.paymentProvider.secretKey),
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

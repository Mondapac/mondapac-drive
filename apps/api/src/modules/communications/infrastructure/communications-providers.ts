import type { Provider } from '@nestjs/common';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import { STACK_SECRETS, type StackSecrets } from '../../../platform/subject-keys/stack-secrets';
import { DeliveryContacts } from '../../delivery/contracts/delivery-contacts.contract';
import { ResolveTrackingLink } from '../../tracking';
import {
  COMMUNICATIONS_REPOSITORY,
  COMMUNICATIONS_SECRETS,
  COMMUNICATIONS_SETTINGS,
  DELIVERY_CONTACT_READER,
  MASKED_VOICE,
  POST_LIMITER,
  RECIPIENT_LINKS,
  WEBHOOK_VERIFIER,
} from '../application/ports';
import {
  ConfigCommunicationsSettings,
  DeliveryContactsAdapter,
  HmacCommunicationsSecrets,
  PlatformPostLimiter,
  TrackingRecipientLinks,
  TwilioMaskedVoice,
  TwilioWebhookVerifier,
  UnconfiguredMaskedVoice,
  voiceCredentials,
} from './communications-adapters';
import { PrismaCommunicationsRepository } from './prisma-communications.repository';

/** The implementations of the communications ports. Only infrastructure/ reaches persistence. */
export const communicationsProviders: Provider[] = [
  {
    provide: COMMUNICATIONS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCommunicationsRepository(prisma),
  },
  {
    provide: DELIVERY_CONTACT_READER,
    inject: [DeliveryContacts],
    useFactory: (contacts: DeliveryContacts) => new DeliveryContactsAdapter(contacts),
  },
  {
    provide: RECIPIENT_LINKS,
    inject: [ResolveTrackingLink],
    useFactory: (links: ResolveTrackingLink) => new TrackingRecipientLinks(links),
  },
  // Masking needs the provider's account and the public URL its webhooks reach; without both,
  // calls are relayed by a dispatcher.
  {
    provide: MASKED_VOICE,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig) => {
      const credentials = voiceCredentials(process.env);
      return credentials === null || config.communicationsWebhookBaseUrl === null
        ? new UnconfiguredMaskedVoice()
        : new TwilioMaskedVoice(credentials);
    },
  },
  {
    provide: WEBHOOK_VERIFIER,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig) =>
      new TwilioWebhookVerifier(
        voiceCredentials(process.env)?.authToken ?? null,
        config.communicationsWebhookBaseUrl,
      ),
  },
  {
    provide: COMMUNICATIONS_SECRETS,
    inject: [STACK_SECRETS],
    useFactory: (secrets: StackSecrets) =>
      new HmacCommunicationsSecrets(secrets.secret('communications.hmac')),
  },
  {
    provide: COMMUNICATIONS_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigCommunicationsSettings(markets),
  },
  SubjectRateLimits,
  {
    provide: POST_LIMITER,
    inject: [SubjectRateLimits],
    useFactory: (limits: SubjectRateLimits) => new PlatformPostLimiter(limits),
  },
];

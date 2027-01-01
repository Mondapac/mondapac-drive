import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { DeliveryFeedbackFacts } from '../../delivery/contracts/delivery-feedback-facts.contract';
import { ResolveTrackingLink } from '../../tracking';
import {
  DELIVERY_FACTS,
  FEEDBACK_REPOSITORY,
  FEEDBACK_SETTINGS,
  TIP_CHECKOUT,
  TRACKING_LINKS,
} from '../application/ports';
import {
  ConfigFeedbackSettings,
  DeliveryFactsAdapter,
  NoTipCheckout,
  TrackingLinksAdapter,
} from './feedback-adapters';
import { PrismaFeedbackRepository } from './prisma-feedback.repository';

/** Feedback's adapters; only infrastructure/ reaches the persistence internals. */
export const feedbackProviders: Provider[] = [
  {
    provide: FEEDBACK_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaFeedbackRepository(prisma),
  },
  {
    provide: DELIVERY_FACTS,
    inject: [DeliveryFeedbackFacts],
    useFactory: (facts: DeliveryFeedbackFacts) => new DeliveryFactsAdapter(facts),
  },
  {
    provide: TRACKING_LINKS,
    inject: [ResolveTrackingLink],
    useFactory: (links: ResolveTrackingLink) => new TrackingLinksAdapter(links),
  },
  {
    provide: FEEDBACK_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigFeedbackSettings(markets),
  },
  { provide: TIP_CHECKOUT, useClass: NoTipCheckout },
];

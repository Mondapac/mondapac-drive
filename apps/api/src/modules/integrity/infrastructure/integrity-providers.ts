import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { STACK_SECRETS, type StackSecrets } from '../../../platform/subject-keys/stack-secrets';
import { DeliveryDispatchView } from '../../delivery';
import { DeliveryTrailForReview } from '../../tracking';
import {
  DELIVERY_DROPOFFS,
  DELIVERY_TRAILS,
  INTEGRITY_KEYS,
  INTEGRITY_REPOSITORY,
  INTEGRITY_SETTINGS,
} from '../application/ports';
import {
  ConfigIntegritySettings,
  DeliveryViewDropoffs,
  TrackingTrails,
} from './integrity-adapters';
import { HmacIntegrityKeys } from './integrity-keys';
import { PrismaIntegrityRepository } from './prisma-integrity.repository';

/** Integrity's adapters; only infrastructure/ reaches the persistence internals. */
export const integrityProviders: Provider[] = [
  {
    provide: INTEGRITY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaIntegrityRepository(prisma),
  },
  {
    provide: INTEGRITY_KEYS,
    inject: [STACK_SECRETS],
    useFactory: (secrets: StackSecrets) => new HmacIntegrityKeys(secrets),
  },
  {
    provide: INTEGRITY_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigIntegritySettings(markets),
  },
  {
    provide: DELIVERY_DROPOFFS,
    inject: [DeliveryDispatchView],
    useFactory: (view: DeliveryDispatchView) => new DeliveryViewDropoffs(view),
  },
  {
    provide: DELIVERY_TRAILS,
    inject: [DeliveryTrailForReview],
    useFactory: (read: DeliveryTrailForReview) => new TrackingTrails(read),
  },
];

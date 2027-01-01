import type { Provider } from '@nestjs/common';
import type { IdGenerator } from '@mondapac-drive/shared-kernel';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  IDEMPOTENCY_STORE,
  KEY_PROFILES,
  KEY_REQUEST_COUNTER,
  MERCHANT_API_SETTINGS,
} from '../application/ports';
import { ConfigMerchantApiSettingsProvider } from './config-merchant-api-settings.provider';
import {
  PrismaIdempotencyStore,
  PrismaKeyProfileRepository,
} from './prisma-merchant-api.repositories';
import { PlatformKeyRequestCounter } from './subject-key-counter';

/** The implementations of the merchant-api ports. Only infrastructure/ reaches persistence. */
export const merchantApiProviders: Provider[] = [
  {
    provide: KEY_PROFILES,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator) =>
      new PrismaKeyProfileRepository(prisma, ids),
  },
  {
    provide: IDEMPOTENCY_STORE,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator) =>
      new PrismaIdempotencyStore(prisma, ids),
  },
  {
    provide: MERCHANT_API_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigMerchantApiSettingsProvider(markets),
  },
  SubjectRateLimits,
  {
    provide: KEY_REQUEST_COUNTER,
    inject: [SubjectRateLimits],
    useFactory: (limits: SubjectRateLimits) => new PlatformKeyRequestCounter(limits),
  },
];

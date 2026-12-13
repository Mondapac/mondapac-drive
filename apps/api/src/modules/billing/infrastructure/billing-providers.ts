import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { DeliveryBillingView } from '../../delivery';
import {
  BILLING_SETTINGS,
  DELIVERY_FEES,
  FEE_LINE_REPOSITORY,
  STATEMENT_REPOSITORY,
} from '../application/ports';
import { ConfigBillingSettingsProvider } from './config-billing-settings.provider';
import { DeliveryModuleFees } from './delivery-fees.adapter';
import { PrismaFeeLineRepository, PrismaStatementRepository } from './prisma-billing.repositories';

/** The implementations of the billing ports. Only infrastructure/ reaches the persistence internals. */
export const billingProviders: Provider[] = [
  {
    provide: FEE_LINE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaFeeLineRepository(prisma),
  },
  {
    provide: STATEMENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaStatementRepository(prisma),
  },
  {
    provide: BILLING_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigBillingSettingsProvider(markets),
  },
  {
    provide: DELIVERY_FEES,
    inject: [DeliveryBillingView],
    useFactory: (view: DeliveryBillingView) => new DeliveryModuleFees(view),
  },
];

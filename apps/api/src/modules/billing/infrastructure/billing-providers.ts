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
import { PAYMENT_SETTINGS, PAYMENTS_REPOSITORY } from '../application/payments-ports';
import { ConfigBillingSettingsProvider } from './config-billing-settings.provider';
import { ConfigPaymentSettings } from './payments-adapters';
import { PrismaPaymentsRepository } from './prisma-payments.repository';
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
    provide: PAYMENTS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaPaymentsRepository(prisma),
  },
  {
    provide: PAYMENT_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigPaymentSettings(markets),
  },
  {
    provide: DELIVERY_FEES,
    inject: [DeliveryBillingView],
    useFactory: (view: DeliveryBillingView) => new DeliveryModuleFees(view),
  },
];

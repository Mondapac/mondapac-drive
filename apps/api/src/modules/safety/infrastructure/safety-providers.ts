import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { MAIL_TRANSPORT, type MailTransport } from '../../../platform/mail/mail-transport';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { DeliverySafetyView } from '../../delivery';
import {
  COURIER_DELIVERIES,
  ON_CALL_NOTIFIER,
  SAFETY_SETTINGS,
  SAFETY_STORE,
} from '../application/ports';
import { ConfigSafetySettingsProvider } from './config-safety-settings.provider';
import { DeliveryCourierDeliveries } from './delivery-courier-deliveries';
import { MailOnCallNotifier } from './mail-on-call-notifier';
import { PrismaSafetyStore } from './prisma-safety.store';

/** The implementations of the safety ports. Only infrastructure/ reaches the persistence internals. */
export const safetyProviders: Provider[] = [
  {
    provide: SAFETY_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaSafetyStore(prisma),
  },
  {
    provide: SAFETY_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigSafetySettingsProvider(markets),
  },
  {
    provide: COURIER_DELIVERIES,
    inject: [DeliverySafetyView],
    useFactory: (view: DeliverySafetyView) => new DeliveryCourierDeliveries(view),
  },
  {
    provide: ON_CALL_NOTIFIER,
    inject: [MAIL_TRANSPORT],
    useFactory: (mail: MailTransport) => new MailOnCallNotifier(mail),
  },
];

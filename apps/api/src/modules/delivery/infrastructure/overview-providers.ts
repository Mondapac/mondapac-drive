import type { Provider } from '@nestjs/common';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { DELIVERY_OVERVIEW_READER } from '../application/overview-ports';
import { PrismaDeliveryOverviewReader } from './prisma-delivery-overview.reader';

/** The dashboard reader (package 72); only infrastructure/ reaches the persistence internals. */
export const overviewProviders: Provider[] = [
  {
    provide: DELIVERY_OVERVIEW_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaDeliveryOverviewReader(prisma),
  },
];

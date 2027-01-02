import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { DeliveryCreditRoom } from '../../billing';
import { DeliveryIncidentFacts } from '../../delivery';
import { RecordAdjustment } from '../../payouts';
import { DeliveryVolumes } from '../../reporting';
import {
  COURIER_ADJUSTER,
  CREDIT_ROOM,
  DELIVERY_LOOKUP,
  INCIDENT_REPOSITORY,
  INCIDENT_SETTINGS,
  VOLUME_READ,
} from '../application/ports';
import {
  ConfigIncidentSettings,
  CourierAdjusterAdapter,
  CreditRoomAdapter,
  DeliveryLookupAdapter,
  VolumeReadAdapter,
} from './incidents-adapters';
import { PrismaIncidentRepository } from './prisma-incident.repository';

/** Incidents' adapters; only infrastructure/ reaches persistence and other modules' facades. */
export const incidentsProviders: Provider[] = [
  {
    provide: INCIDENT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaIncidentRepository(prisma),
  },
  {
    provide: DELIVERY_LOOKUP,
    inject: [DeliveryIncidentFacts],
    useFactory: (facts: DeliveryIncidentFacts) => new DeliveryLookupAdapter(facts),
  },
  {
    provide: CREDIT_ROOM,
    inject: [DeliveryCreditRoom],
    useFactory: (room: DeliveryCreditRoom) => new CreditRoomAdapter(room),
  },
  {
    provide: COURIER_ADJUSTER,
    inject: [RecordAdjustment],
    useFactory: (record: RecordAdjustment) => new CourierAdjusterAdapter(record),
  },
  {
    provide: VOLUME_READ,
    inject: [DeliveryVolumes],
    useFactory: (volumes: DeliveryVolumes) => new VolumeReadAdapter(volumes),
  },
  {
    provide: INCIDENT_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigIncidentSettings(markets),
  },
];

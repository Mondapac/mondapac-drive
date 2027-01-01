import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import {
  DeliveryPlacesView,
  RecordAutoArrival,
  UndoAutoArrival,
  ViewAssignment,
  ViewDelivery,
  ViewStopsOfDeliveries,
} from '../../delivery';
import { FindStopPresence, OwnLivePosition, PositionAtTime } from '../../tracking';
import {
  ACCESS_CODES,
  COURIER_TRACKING,
  DELIVERY_STOPS,
  PLACE_KEYS,
  PLACES_REPOSITORY,
  PLACES_SETTINGS,
} from '../application/ports';
import {
  ConfigPlacesSettings,
  DeliveryModuleStops,
  Sha256PlaceKeys,
  SubjectKeyAccessCodes,
  TrackingModuleCouriers,
} from './places-adapters';
import { PrismaPlacesRepository } from './prisma-places.repository';

/** Places' adapters; only infrastructure/ reaches the persistence and key internals. */
export const placesProviders: Provider[] = [
  {
    provide: PLACES_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaPlacesRepository(prisma),
  },
  { provide: PLACE_KEYS, useFactory: () => new Sha256PlaceKeys() },
  {
    provide: ACCESS_CODES,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService) => new SubjectKeyAccessCodes(keys),
  },
  {
    provide: DELIVERY_STOPS,
    inject: [
      ViewAssignment,
      ViewDelivery,
      DeliveryPlacesView,
      RecordAutoArrival,
      UndoAutoArrival,
      ViewStopsOfDeliveries,
    ],
    useFactory: (
      assignment: ViewAssignment,
      admin: ViewDelivery,
      system: DeliveryPlacesView,
      record: RecordAutoArrival,
      undo: UndoAutoArrival,
      many: ViewStopsOfDeliveries,
    ) => new DeliveryModuleStops({ assignment, admin, system, record, undo, many }),
  },
  {
    provide: COURIER_TRACKING,
    inject: [FindStopPresence, PositionAtTime, OwnLivePosition],
    useFactory: (presence: FindStopPresence, position: PositionAtTime, own: OwnLivePosition) =>
      new TrackingModuleCouriers(presence, position, own),
  },
  {
    provide: PLACES_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigPlacesSettings(markets),
  },
];

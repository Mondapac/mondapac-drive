import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule } from '../delivery';
import { TrackingModule } from '../tracking';
import {
  ACCESS_CODES,
  COURIER_TRACKING,
  DELIVERY_STOPS,
  PLACE_KEYS,
  PLACES_REPOSITORY,
  PLACES_SETTINGS,
  type DeliveryStops,
  type PlaceKeys,
  type PlacesRepository,
  type PlacesSettingsProvider,
} from './application/ports';
import type { PlacesDependencies } from './application/places';
import {
  FindLowConfidence,
  ForgetPin,
  HidePlaceNote,
  ListPlaces,
  RemoveAccessCode,
  ViewDeliveryChecks,
  ViewGeofenceSummary,
  ViewPlace,
  type AdminPlacesDependencies,
} from './application/use-cases/admin-places.use-case';
import { SweepArrivals } from './application/use-cases/arrival-sweep.use-case';
import {
  AddStopNote,
  CorrectStopPin,
  RevealAccessCode,
  UndoStopArrival,
  ViewStopPlace,
  type CourierStopDependencies,
} from './application/use-cases/courier-stop.use-case';
import { LearnFromHandover, RecordManualArrival } from './application/use-cases/learn.use-case';
import { PurgePlaceData } from './application/use-cases/purge.use-case';
import { PLACES_PERMISSIONS } from './contracts/permissions';
import { PLACES_AUDIT_ACTIONS } from './domain/audit-actions';
import { placesProviders } from './infrastructure/places-providers';
import { AdminPlacesController } from './presentation/admin-places.controller';
import { CourierPlacesController } from './presentation/courier-places.controller';
import { arrivalSweepJob, purgePlaceDataJob } from './presentation/jobs/places.jobs';
import { placesSubscriptions } from './presentation/subscribers/places.subscriptions';

/** What every places use case is built with. */
const BASE = [
  USE_CASE_GATE,
  PLACES_REPOSITORY,
  PLACE_KEYS,
  DELIVERY_STOPS,
  PLACES_SETTINGS,
  UNIT_OF_WORK,
  CLOCK,
  ID_GENERATOR,
] as const;

/** A use case's provider: the base dependencies and the extra ones it names. */
function useCase<U, D extends PlacesDependencies>(
  type: new (gate: UseCaseGate, deps: D) => U,
  extra: Readonly<Record<string, symbol>> = {},
): FactoryProvider<U> {
  const names = Object.keys(extra);
  return {
    provide: type,
    inject: [...BASE, ...Object.values(extra)],
    useFactory: (
      gate: UseCaseGate,
      places: PlacesRepository,
      keys: PlaceKeys,
      deliveries: DeliveryStops,
      settings: PlacesSettingsProvider,
      unitOfWork: UnitOfWork,
      clock: Clock,
      ids: IdGenerator,
      ...rest: unknown[]
    ) =>
      new type(gate, {
        places,
        keys,
        deliveries,
        settings,
        unitOfWork,
        clock,
        ids,
        ...Object.fromEntries(names.map((name, index) => [name, rest[index]])),
      } as D),
  };
}

const CODES = { codes: ACCESS_CODES };
const AUDIT = { audit: AUDIT_WRITER };
const TRACKING = { tracking: COURIER_TRACKING };

/**
 * Places (package 94): what couriers learn about an address (entrance, parking, gate code,
 * notes, the pin) and geofence arrival. Couriers read and add to it for the stops of their own
 * running deliveries; admins see and clean it in the panel; a job watches running couriers and
 * subscribers learn from handovers. It reaches delivery and tracking through their public use
 * cases only. Nothing here penalises a courier.
 */
@Module({
  imports: [DeliveryModule, TrackingModule],
  controllers: [CourierPlacesController, AdminPlacesController],
  providers: [
    registerPermissions('places', PLACES_PERMISSIONS),
    registerAuditActions('places', PLACES_AUDIT_ACTIONS),
    PersistenceModule.auditWriterFor('places'),
    ...placesProviders,
    ...[ViewStopPlace, RevealAccessCode, AddStopNote, CorrectStopPin, UndoStopArrival].map((type) =>
      useCase<unknown, CourierStopDependencies>(type, { ...CODES, ...AUDIT, ...TRACKING }),
    ),
    ...[
      ListPlaces,
      ViewPlace,
      HidePlaceNote,
      RemoveAccessCode,
      ForgetPin,
      ViewDeliveryChecks,
      FindLowConfidence,
      ViewGeofenceSummary,
    ].map((type) => useCase<unknown, AdminPlacesDependencies>(type, AUDIT)),
    useCase(SweepArrivals, TRACKING),
    useCase(LearnFromHandover, TRACKING),
    useCase(RecordManualArrival),
    useCase(PurgePlaceData),
    registerSubscriptionsFrom(
      'places',
      [LearnFromHandover, RecordManualArrival],
      (learn: LearnFromHandover, arrivals: RecordManualArrival) =>
        placesSubscriptions(learn, arrivals),
    ),
    registerJobsFrom(
      'places',
      [SweepArrivals, PurgePlaceData],
      (sweep: SweepArrivals, purge: PurgePlaceData) => [
        arrivalSweepJob(sweep),
        purgePlaceDataJob(purge),
      ],
    ),
  ],
})
export class PlacesModule {}

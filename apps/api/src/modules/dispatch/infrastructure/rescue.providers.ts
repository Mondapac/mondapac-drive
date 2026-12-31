import type { Provider } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { OUTBOX_WRITER, type OutboxWriter } from '../../../platform/events/outbox-writer';
import { registerJobsFrom } from '../../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  COURIER_ACCOUNTS,
  COURIER_AVAILABILITY,
  COURIER_HOLDS,
  COURIER_PROXIMITY,
  DELIVERY_FACTS,
  DISPATCH_JOB_REPOSITORY,
  DISPATCH_SETTINGS,
  PICKUP_TRAVEL_TIMES,
  type CourierAccounts,
  type CourierAvailability,
  type CourierHoldRepository,
  type CourierProximity,
  type DeliveryFacts,
  type DispatchJobRepository,
  type DispatchSettingsProvider,
  type PickupTravelTimes,
} from '../application/ports';
import type { RescueCandidatesDependencies } from '../application/use-cases/rescue-candidates';
import { RescueDelivery } from '../application/use-cases/rescue-delivery.use-case';
import {
  COURIER_LOCATOR,
  ETA_WATCH_METRICS,
  ETA_WATCH_REPOSITORY,
  type CourierLocator,
  type EtaWatchMetrics,
  type EtaWatchRepository,
} from '../application/use-cases/rescue-ports';
import { ViewEtaWatch, ViewRescueOptions } from '../application/use-cases/rescue-view.use-case';
import { WatchDeliveryEtas } from '../application/use-cases/rescue-watch.use-case';
import { watchDeliveryEtasJob } from '../presentation/jobs/watch-delivery-etas.job';

/** What finding rescuers needs, as one injectable bundle. */
const RESCUE_CANDIDATES_DEPENDENCIES = Symbol('RescueCandidatesDependencies');

/**
 * The delay watch and rescue (handoff 96): its use cases and its job. Kept apart from the
 * dispatch module's own list so the package adds one line there.
 */
export const rescueProviders: Provider[] = [
  {
    provide: RESCUE_CANDIDATES_DEPENDENCIES,
    inject: [
      COURIER_AVAILABILITY,
      COURIER_PROXIMITY,
      PICKUP_TRAVEL_TIMES,
      DISPATCH_JOB_REPOSITORY,
      COURIER_HOLDS,
      UNIT_OF_WORK,
      CLOCK,
    ],
    useFactory: (
      availability: CourierAvailability,
      proximity: CourierProximity,
      travel: PickupTravelTimes,
      jobs: DispatchJobRepository,
      holds: CourierHoldRepository,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ): RescueCandidatesDependencies => ({
      availability,
      proximity,
      travel,
      jobs,
      holds,
      unitOfWork,
      clock,
    }),
  },
  {
    provide: WatchDeliveryEtas,
    inject: [
      USE_CASE_GATE,
      RESCUE_CANDIDATES_DEPENDENCIES,
      ETA_WATCH_REPOSITORY,
      DELIVERY_FACTS,
      COURIER_LOCATOR,
      DISPATCH_SETTINGS,
      OUTBOX_WRITER,
      AUDIT_WRITER,
      ETA_WATCH_METRICS,
    ],
    useFactory: (
      gate: UseCaseGate,
      base: RescueCandidatesDependencies,
      watch: EtaWatchRepository,
      facts: DeliveryFacts,
      locator: CourierLocator,
      settings: DispatchSettingsProvider,
      outbox: OutboxWriter,
      audit: AuditWriter,
      metrics: EtaWatchMetrics,
    ) =>
      new WatchDeliveryEtas(gate, {
        ...base,
        watch,
        facts,
        locator,
        settings,
        outbox,
        audit,
        metrics,
      }),
  },
  {
    provide: ViewEtaWatch,
    inject: [USE_CASE_GATE, ETA_WATCH_REPOSITORY, DISPATCH_SETTINGS, UNIT_OF_WORK],
    useFactory: (
      gate: UseCaseGate,
      watch: EtaWatchRepository,
      settings: DispatchSettingsProvider,
      unitOfWork: UnitOfWork,
    ) => new ViewEtaWatch(gate, { watch, settings, unitOfWork }),
  },
  {
    provide: ViewRescueOptions,
    inject: [
      USE_CASE_GATE,
      RESCUE_CANDIDATES_DEPENDENCIES,
      ETA_WATCH_REPOSITORY,
      DISPATCH_SETTINGS,
    ],
    useFactory: (
      gate: UseCaseGate,
      base: RescueCandidatesDependencies,
      watch: EtaWatchRepository,
      settings: DispatchSettingsProvider,
    ) => new ViewRescueOptions(gate, { ...base, watch, settings }),
  },
  {
    provide: RescueDelivery,
    inject: [
      USE_CASE_GATE,
      DISPATCH_JOB_REPOSITORY,
      ETA_WATCH_REPOSITORY,
      COURIER_ACCOUNTS,
      OUTBOX_WRITER,
      AUDIT_WRITER,
      UNIT_OF_WORK,
      CLOCK,
      ETA_WATCH_METRICS,
    ],
    useFactory: (
      gate: UseCaseGate,
      jobs: DispatchJobRepository,
      watch: EtaWatchRepository,
      couriers: CourierAccounts,
      outbox: OutboxWriter,
      audit: AuditWriter,
      unitOfWork: UnitOfWork,
      clock: Clock,
      metrics: EtaWatchMetrics,
    ) =>
      new RescueDelivery(gate, {
        jobs,
        watch,
        couriers,
        outbox,
        audit,
        unitOfWork,
        clock,
        metrics,
      }),
  },
  registerJobsFrom('dispatch', [WatchDeliveryEtas], (watch: WatchDeliveryEtas) => [
    watchDeliveryEtasJob(watch),
  ]),
];

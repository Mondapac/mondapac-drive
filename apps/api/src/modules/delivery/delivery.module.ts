import { DeliveryIncidentFacts } from './application/use-cases/incident-facts.use-case';
import { Module, type FactoryProvider } from '@nestjs/common';
import { IdentityModule } from '../identity';
import { PhotoProofPolicies } from './contracts/photo-proof-policy';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { OBJECT_STORE, type ObjectStore } from '../../platform/storage/object-store';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import type { DeliveryAccessDependencies } from './application/deliveries';
import { DeliveryPricing } from './application/pricing';
import {
  DELIVERY_OVERVIEW_READER,
  type DeliveryOverviewReader,
} from './application/overview-ports';
import { ViewDeliveryOverview } from './application/use-cases/delivery-overview.use-case';
import {
  SELLER_PROFILES,
  SELLER_READER,
  type SellerProfileRepository,
  type SellerReader,
} from './application/seller-ports';
import {
  ListSellers,
  SaveSellerProfile,
  ViewSeller,
  type SellerDependencies,
} from './application/use-cases/sellers.use-case';
import { AdminSellerController } from './presentation/seller.controller';
import { overviewProviders } from './infrastructure/overview-providers';
import { AdminDeliveryOverviewController } from './presentation/delivery-overview.controller';
import { AdminDeliveryAiController } from './presentation/delivery-ai.controller';
import {
  DelayExplanationAvailability,
  ExplainDelay,
} from './application/use-cases/delay-explanation.use-case';
import { deliveryAiProviders } from './infrastructure/delivery-ai';
import {
  COURIER_ACCOUNTS,
  DELAY_EXPLAINER,
  DELIVERY_ACTIVITY,
  DELIVERY_MAP_LINES,
  DELIVERY_REPOSITORY,
  DISTANCE_PROVIDER,
  GEOCODER,
  MARKET_SETTINGS,
  PARCEL_CUSTODY,
  PROOF_PHOTOS,
  RECIPIENT_PINS,
  type CourierAccounts,
  type DelayExplainer,
  type DeliveryActivityRepository,
  type MapLines,
  type DeliveryRepository,
  type DistanceProvider,
  type Geocoder,
  type MarketSettingsProvider,
  type ParcelCustodyRepository,
  type ProofPhotoRepository,
  type RecipientPins,
} from './application/ports';
import { UploadProofPhoto } from './application/use-cases/upload-proof-photo.use-case';
import { DeliveryContacts } from './contracts/delivery-contacts.contract';
import {
  CancelDelivery,
  DispatchDelivery,
  ListDeliveries,
  ViewDelivery,
} from './application/use-cases/admin-deliveries.use-case';
import {
  AddDeliveryNote,
  BookDeliveryAgain,
  CountDeliveries,
  EditDeliveryDropoff,
  MarkDeliveryFailed,
  RequestDeliveryCredit,
  StartReattempt,
  StartReturn,
  ViewDeliveryDetail,
  ViewProofPhoto,
  type DeliveryOperationsDependencies,
} from './application/use-cases/admin-operations.use-case';
import { BookDelivery } from './application/use-cases/book-delivery.use-case';
import { ViewDeliveryLine } from './application/use-cases/delivery-line.use-case';
import {
  ReportAssignmentEvent,
  ViewAssignment,
} from './application/use-cases/courier-deliveries.use-case';
import {
  RecordDispatchAssignment,
  RecordDispatchDecline,
  RecordDispatchExhausted,
} from './application/use-cases/dispatch-link.use-case';
import { CancelBooking, ViewBooking } from './application/use-cases/merchant-deliveries.use-case';
import { QuoteDelivery } from './application/use-cases/quote-delivery.use-case';
import { DeliverySafetyView } from './application/use-cases/safety-read.use-case';
import {
  ListBookings,
  SimulateCourierStep,
  UpdateBookingInstructions,
} from './application/use-cases/merchant-api.use-case';
import {
  DeliveryBillingView,
  DeliveryDispatchView,
  DeliveryReportView,
  DeliveryRecipients,
  DeliveryReferences,
} from './application/use-cases/system-reads.use-case';
import { RecordAutoArrival, UndoAutoArrival } from './application/use-cases/auto-arrival.use-case';
import {
  DeliveryPlacesView,
  ViewStopsOfDeliveries,
} from './application/use-cases/places-view.use-case';
import { DELIVERY_PERMISSIONS } from './contracts/permissions';
import { DELIVERY_AUDIT_ACTIONS } from './domain/audit-actions';
import { DELIVERY_EVENTS } from './domain/events/delivery-events';
import { deliveryProviders } from './infrastructure/delivery-providers';
import {
  AdminDeliveryController,
  CourierDeliveryController,
  MerchantDeliveryController,
} from './presentation/delivery.controller';
import { dispatchSubscriptions } from './presentation/subscribers/dispatch.subscriptions';
import { READY_SIGNALS, type ReadySignalRepository } from './application/ready-ports';
import {
  MarkOrderReady,
  ViewMerchantScorecards,
  ViewOrderReadiness,
  ViewSellerScorecards,
  type ReadySignalDependencies,
  type ScorecardDependencies,
} from './application/use-cases/seller-sla.use-case';
import {
  AdminSellerSlaController,
  MerchantSellerSlaController,
} from './presentation/seller-sla.controller';
import { parcelCustodyProviders } from './infrastructure/parcel-custody-providers';
import { PurgeCustodyPoints } from './application/use-cases/parcel-custody.use-case';
import { purgeCustodyPointsJob } from './presentation/jobs/purge-custody-points.job';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import {
  AdminCustodyController,
  CourierParcelController,
  MerchantLabelController,
} from './presentation/parcel-custody.controller';

const pricingProvider: FactoryProvider<DeliveryPricing> = {
  provide: DeliveryPricing,
  inject: [MARKET_SETTINGS, DISTANCE_PROVIDER, GEOCODER, CLOCK],
  useFactory: (
    markets: MarketSettingsProvider,
    distances: DistanceProvider,
    geocoder: Geocoder,
    clock: Clock,
  ) => new DeliveryPricing({ markets, distances, geocoder, clock }),
};

/** What every use case over one delivery is built with, in its constructor's order. */
const DELIVERY_DEPENDENCIES = [
  USE_CASE_GATE,
  DELIVERY_REPOSITORY,
  MARKET_SETTINGS,
  UNIT_OF_WORK,
  CLOCK,
  OUTBOX_WRITER,
] as const;

/** The provider of a use case over one delivery: the gate and the delivery ports. */
function deliveryUseCase<U>(
  type: new (gate: UseCaseGate, deps: DeliveryAccessDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [...DELIVERY_DEPENDENCIES],
    useFactory: (
      gate: UseCaseGate,
      deliveries: DeliveryRepository,
      markets: MarketSettingsProvider,
      unitOfWork: UnitOfWork,
      clock: Clock,
      outbox: OutboxWriter,
    ) => new type(gate, { deliveries, markets, unitOfWork, clock, outbox }),
  };
}

/** The provider of an admin operation on one delivery (package 64): every delivery port. */
function operationsUseCase<U>(
  type: new (gate: UseCaseGate, deps: DeliveryOperationsDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      ...DELIVERY_DEPENDENCIES,
      DELIVERY_ACTIVITY,
      PROOF_PHOTOS,
      OBJECT_STORE,
      AUDIT_WRITER,
      ID_GENERATOR,
      DeliveryPricing,
    ],
    useFactory: (
      gate: UseCaseGate,
      deliveries: DeliveryRepository,
      markets: MarketSettingsProvider,
      unitOfWork: UnitOfWork,
      clock: Clock,
      outbox: OutboxWriter,
      activity: DeliveryActivityRepository,
      photos: ProofPhotoRepository,
      files: ObjectStore,
      audit: AuditWriter,
      ids: IdGenerator,
      pricing: DeliveryPricing,
    ) =>
      new type(gate, {
        deliveries,
        markets,
        unitOfWork,
        clock,
        outbox,
        activity,
        photos,
        files,
        audit,
        ids,
        pricing,
      }),
  };
}

/** The provider of a use case of the sellers view (package 67). */
function sellerUseCase<U>(
  type: new (gate: UseCaseGate, deps: SellerDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      SELLER_READER,
      SELLER_PROFILES,
      MARKET_SETTINGS,
      UNIT_OF_WORK,
      CLOCK,
      ID_GENERATOR,
      AUDIT_WRITER,
    ],
    useFactory: (
      gate: UseCaseGate,
      sellers: SellerReader,
      profiles: SellerProfileRepository,
      markets: MarketSettingsProvider,
      unitOfWork: UnitOfWork,
      clock: Clock,
      ids: IdGenerator,
      audit: AuditWriter,
    ) => new type(gate, { sellers, profiles, markets, unitOfWork, clock, ids, audit }),
  };
}

/** The provider of a ready-signal use case (package 101). */
function readyUseCase<U>(
  type: new (gate: UseCaseGate, deps: ReadySignalDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      READY_SIGNALS,
      MARKET_SETTINGS,
      UNIT_OF_WORK,
      CLOCK,
      ID_GENERATOR,
      OUTBOX_WRITER,
    ],
    useFactory: (
      gate: UseCaseGate,
      readySignals: ReadySignalRepository,
      markets: MarketSettingsProvider,
      unitOfWork: UnitOfWork,
      clock: Clock,
      ids: IdGenerator,
      outbox: OutboxWriter,
    ) => new type(gate, { readySignals, markets, unitOfWork, clock, ids, outbox }),
  };
}

/** The provider of a seller scorecard use case (package 101). */
function scorecardUseCase<U>(
  type: new (gate: UseCaseGate, deps: ScorecardDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, SELLER_READER, MARKET_SETTINGS, UNIT_OF_WORK, CLOCK],
    useFactory: (
      gate: UseCaseGate,
      sellers: SellerReader,
      markets: MarketSettingsProvider,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ) => new type(gate, { sellers, markets, unitOfWork, clock }),
  };
}

/**
 * Delivery: quote, book and follow a delivery through its lifecycle, with cold-chain readings
 * and proof of delivery. Deliveries are stored in PostgreSQL through the platform's unit of work.
 * Every entry goes through a use case behind the UseCaseGate: merchants (API keys) quote, book,
 * read and cancel their own deliveries; couriers read and report on their own assignments;
 * operators and dispatchers read, dispatch and cancel any delivery of the Market. Every change
 * writes its `delivery.*` event into the delivery outbox in the same unit; dispatch's assignments
 * and exhausted jobs come back through the subscriptions; dispatch and notifications read a
 * delivery through the `system` reads exported below.
 */
@Module({
  imports: [IdentityModule],
  controllers: [
    MerchantDeliveryController,
    CourierDeliveryController,
    AdminDeliveryController,
    AdminDeliveryOverviewController,
    AdminDeliveryAiController,
    AdminSellerController,
    MerchantSellerSlaController,
    AdminSellerSlaController,
    // Package 93: parcel scans, custody and labels.
    CourierParcelController,
    AdminCustodyController,
    MerchantLabelController,
  ],
  providers: [
    registerPermissions('delivery', DELIVERY_PERMISSIONS),
    ...deliveryProviders,
    ...parcelCustodyProviders,
    pricingProvider,
    {
      provide: QuoteDelivery,
      inject: [USE_CASE_GATE, DeliveryPricing, CLOCK],
      useFactory: (gate: UseCaseGate, pricing: DeliveryPricing, clock: Clock) =>
        new QuoteDelivery(gate, { pricing, clock }),
    },
    {
      provide: BookDelivery,
      inject: [
        USE_CASE_GATE,
        DeliveryPricing,
        DELIVERY_REPOSITORY,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
        OUTBOX_WRITER,
        PARCEL_CUSTODY,
        MARKET_SETTINGS,
      ],
      useFactory: (
        gate: UseCaseGate,
        pricing: DeliveryPricing,
        deliveries: DeliveryRepository,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
        outbox: OutboxWriter,
        custody: ParcelCustodyRepository,
        markets: MarketSettingsProvider,
      ) =>
        new BookDelivery(gate, {
          pricing,
          deliveries,
          unitOfWork,
          ids,
          clock,
          outbox,
          custody,
          markets,
        }),
    },
    deliveryUseCase(ViewBooking),
    deliveryUseCase(CancelBooking),
    // The public merchant API v1 (package 104).
    deliveryUseCase(ListBookings),
    deliveryUseCase(UpdateBookingInstructions),
    deliveryUseCase(SimulateCourierStep),
    deliveryUseCase(ViewAssignment),
    {
      provide: ReportAssignmentEvent,
      inject: [
        ...DELIVERY_DEPENDENCIES,
        RECIPIENT_PINS,
        PROOF_PHOTOS,
        READY_SIGNALS,
        PhotoProofPolicies,
        PARCEL_CUSTODY,
      ],
      useFactory: (
        gate: UseCaseGate,
        deliveries: DeliveryRepository,
        markets: MarketSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        outbox: OutboxWriter,
        pins: RecipientPins,
        photos: ProofPhotoRepository,
        readySignals: ReadySignalRepository,
        photoProof: PhotoProofPolicies,
        custody: ParcelCustodyRepository,
      ) =>
        new ReportAssignmentEvent(gate, {
          deliveries,
          markets,
          unitOfWork,
          clock,
          outbox,
          pins,
          photos,
          readySignals,
          photoProof,
          custody,
        }),
    },
    {
      provide: UploadProofPhoto,
      inject: [...DELIVERY_DEPENDENCIES, PROOF_PHOTOS, OBJECT_STORE, ID_GENERATOR],
      useFactory: (
        gate: UseCaseGate,
        deliveries: DeliveryRepository,
        markets: MarketSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        outbox: OutboxWriter,
        photos: ProofPhotoRepository,
        files: ObjectStore,
        ids: IdGenerator,
      ) =>
        new UploadProofPhoto(gate, {
          deliveries,
          markets,
          unitOfWork,
          clock,
          outbox,
          photos,
          files,
          ids,
        }),
    },
    deliveryUseCase(ListDeliveries),
    // Package 72: the dashboard's figures.
    ...overviewProviders,
    {
      provide: ViewDeliveryOverview,
      inject: [USE_CASE_GATE, DELIVERY_OVERVIEW_READER, MARKET_SETTINGS, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        overview: DeliveryOverviewReader,
        markets: MarketSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new ViewDeliveryOverview(gate, { overview, markets, unitOfWork, clock }),
    },
    deliveryUseCase(ViewDelivery),
    // Handoff 84: "why is this delivery late" (off until an admin turns it on).
    ...deliveryAiProviders,
    {
      provide: ExplainDelay,
      inject: [...DELIVERY_DEPENDENCIES, DELAY_EXPLAINER],
      useFactory: (
        gate: UseCaseGate,
        deliveries: DeliveryRepository,
        markets: MarketSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        outbox: OutboxWriter,
        explainer: DelayExplainer,
      ) => new ExplainDelay(gate, { deliveries, markets, unitOfWork, clock, outbox, explainer }),
    },
    {
      provide: DelayExplanationAvailability,
      inject: [USE_CASE_GATE, DELAY_EXPLAINER],
      useFactory: (gate: UseCaseGate, explainer: DelayExplainer) =>
        new DelayExplanationAvailability(gate, explainer),
    },
    // Package 67: the sellers (pickup points) view and their ops profiles.
    sellerUseCase(ListSellers),
    sellerUseCase(ViewSeller),
    sellerUseCase(SaveSellerProfile),
    readyUseCase(MarkOrderReady),
    readyUseCase(ViewOrderReadiness),
    scorecardUseCase(ViewSellerScorecards),
    scorecardUseCase(ViewMerchantScorecards),
    operationsUseCase(CountDeliveries),
    operationsUseCase(ViewDeliveryDetail),
    {
      provide: ViewDeliveryLine,
      inject: [...DELIVERY_DEPENDENCIES, DELIVERY_MAP_LINES],
      useFactory: (
        gate: UseCaseGate,
        deliveries: DeliveryRepository,
        markets: MarketSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        outbox: OutboxWriter,
        lines: MapLines,
      ) => new ViewDeliveryLine(gate, { deliveries, markets, unitOfWork, clock, outbox, lines }),
    },
    operationsUseCase(ViewProofPhoto),
    operationsUseCase(AddDeliveryNote),
    operationsUseCase(EditDeliveryDropoff),
    operationsUseCase(MarkDeliveryFailed),
    operationsUseCase(StartReattempt),
    operationsUseCase(StartReturn),
    operationsUseCase(BookDeliveryAgain),
    operationsUseCase(RequestDeliveryCredit),
    {
      provide: DispatchDelivery,
      inject: [
        USE_CASE_GATE,
        DELIVERY_REPOSITORY,
        MARKET_SETTINGS,
        UNIT_OF_WORK,
        CLOCK,
        OUTBOX_WRITER,
        COURIER_ACCOUNTS,
      ],
      useFactory: (
        gate: UseCaseGate,
        deliveries: DeliveryRepository,
        markets: MarketSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        outbox: OutboxWriter,
        couriers: CourierAccounts,
      ) => new DispatchDelivery(gate, { deliveries, markets, unitOfWork, clock, outbox, couriers }),
    },
    deliveryUseCase(CancelDelivery),
    deliveryUseCase(RecordDispatchAssignment),
    deliveryUseCase(RecordDispatchExhausted),
    deliveryUseCase(RecordDispatchDecline),
    {
      provide: DeliveryDispatchView,
      inject: [...DELIVERY_DEPENDENCIES, READY_SIGNALS],
      useFactory: (
        gate: UseCaseGate,
        deliveries: DeliveryRepository,
        markets: MarketSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        outbox: OutboxWriter,
        readySignals: ReadySignalRepository,
      ) =>
        new DeliveryDispatchView(gate, {
          deliveries,
          markets,
          unitOfWork,
          clock,
          outbox,
          readySignals,
        }),
    },
    deliveryUseCase(DeliveryBillingView),
    deliveryUseCase(DeliverySafetyView),
    deliveryUseCase(DeliveryReferences),
    deliveryUseCase(DeliveryReportView),
    deliveryUseCase(DeliveryIncidentFacts),
    // Package 94: places' read, and the automatic arrival and its undo.
    deliveryUseCase(DeliveryPlacesView),
    deliveryUseCase(ViewStopsOfDeliveries),
    deliveryUseCase(RecordAutoArrival),
    deliveryUseCase(UndoAutoArrival),
    {
      provide: DeliveryContacts,
      inject: [DELIVERY_REPOSITORY, UNIT_OF_WORK],
      useFactory: (deliveries: DeliveryRepository, unitOfWork: UnitOfWork) =>
        new DeliveryContacts({ deliveries, unitOfWork }),
    },
    {
      provide: DeliveryRecipients,
      inject: [...DELIVERY_DEPENDENCIES, RECIPIENT_PINS],
      useFactory: (
        gate: UseCaseGate,
        deliveries: DeliveryRepository,
        markets: MarketSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        outbox: OutboxWriter,
        pins: RecipientPins,
      ) => new DeliveryRecipients(gate, { deliveries, markets, unitOfWork, clock, outbox, pins }),
    },
    PersistenceModule.outboxWriterFor('delivery'),
    PersistenceModule.auditWriterFor('delivery'),
    registerAuditActions('delivery', DELIVERY_AUDIT_ACTIONS),
    registerEvents('delivery', DELIVERY_EVENTS),
    PhotoProofPolicies,
    // Package 93: courier positions in the custody log are cleared after the Market's retention.
    registerJobsFrom('delivery', [PurgeCustodyPoints], (purge: PurgeCustodyPoints) => [
      purgeCustodyPointsJob(purge),
    ]),
    registerSubscriptionsFrom(
      'delivery',
      [RecordDispatchAssignment, RecordDispatchExhausted, RecordDispatchDecline],
      (
        assignment: RecordDispatchAssignment,
        exhausted: RecordDispatchExhausted,
        decline: RecordDispatchDecline,
      ) => dispatchSubscriptions(assignment, exhausted, decline),
    ),
  ],
  exports: [
    // Handoff 99: integrity plugs its "photo proof only" decision in here.
    PhotoProofPolicies,
    DeliveryDispatchView,
    DeliveryRecipients,
    DeliveryReferences,
    DeliveryBillingView,
    DeliveryReportView,
    DeliveryIncidentFacts,
    DeliveryPlacesView,
    ViewStopsOfDeliveries,
    RecordAutoArrival,
    UndoAutoArrival,
    ViewAssignment,
    ViewDelivery,
    DeliveryContacts,
    // The merchant's use cases, for the public merchant API v1 (package 104).
    QuoteDelivery,
    BookDelivery,
    ViewBooking,
    CancelBooking,
    ListBookings,
    UpdateBookingInstructions,
    SimulateCourierStep,
    DeliverySafetyView,
  ],
})
export class DeliveryModule {}

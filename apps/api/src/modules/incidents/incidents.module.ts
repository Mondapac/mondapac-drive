import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { BillingModule } from '../billing';
import { DeliveryModule } from '../delivery';
import { PayoutsModule } from '../payouts';
import { ReportingModule } from '../reporting';
import type { IncidentsDependencies } from './application/dependencies';
import {
  COURIER_ADJUSTER,
  CREDIT_ROOM,
  DELIVERY_LOOKUP,
  INCIDENT_REPOSITORY,
  INCIDENT_SETTINGS,
  VOLUME_READ,
  type CourierAdjuster,
  type CreditRoomRead,
  type DeliveryLookup,
  type IncidentRepository,
  type IncidentSettingsProvider,
  type VolumeRead,
} from './application/ports';
import {
  AddIncidentEvidence,
  AddIncidentNote,
  AdjustIncidentCourier,
  AssignIncident,
  CloseIncident,
  CreditIncident,
  DecideIncidentCredit,
  ReopenIncident,
  ResolveIncident,
} from './application/use-cases/manage-incident.use-case';
import {
  ReportIncident,
  ReportIncidentAsCourier,
  ReportIncidentAsMerchant,
} from './application/use-cases/report-incident.use-case';
import {
  ListCourierIncidents,
  ListIncidents,
  ListMerchantIncidents,
  ViewIncident,
  ViewIncidentReport,
} from './application/use-cases/view-incidents.use-case';
import { INCIDENTS_PERMISSIONS } from './contracts/permissions';
import { INCIDENTS_AUDIT_ACTIONS } from './domain/audit-actions';
import { INCIDENTS_EVENTS } from './domain/events';
import { incidentsProviders } from './infrastructure/incidents-providers';
import { AdminIncidentsController } from './presentation/admin-incidents.controller';
import {
  CourierIncidentsController,
  MerchantIncidentsController,
} from './presentation/reporter-incidents.controller';

/** The ports of {@link IncidentsDependencies}, in the order the factory receives them. */
const DEPENDENCY_TOKENS = [
  INCIDENT_REPOSITORY,
  DELIVERY_LOOKUP,
  CREDIT_ROOM,
  COURIER_ADJUSTER,
  VOLUME_READ,
  INCIDENT_SETTINGS,
  UNIT_OF_WORK,
  OUTBOX_WRITER,
  AUDIT_WRITER,
  CLOCK,
  ID_GENERATOR,
];

/** The provider of one use case: the gate and every incidents port. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: IncidentsDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...DEPENDENCY_TOKENS],
    useFactory: (
      gate: UseCaseGate,
      incidents: IncidentRepository,
      deliveries: DeliveryLookup,
      creditRoom: CreditRoomRead,
      adjuster: CourierAdjuster,
      volumes: VolumeRead,
      settings: IncidentSettingsProvider,
      unitOfWork: UnitOfWork,
      outbox: OutboxWriter,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) =>
      new type(gate, {
        incidents,
        deliveries,
        creditRoom,
        adjuster,
        volumes,
        settings,
        unitOfWork,
        outbox,
        audit,
        clock,
        ids,
      }),
  };
}

/**
 * Incidents and claims (handoff 92): problems with a delivery or on the road, reported from the
 * panel, the courier app or the merchant API, investigated by an admin to an outcome. A credit
 * to the merchant goes to billing as `incidents.credit-approved` (above the Market's threshold
 * after a second admin); an adjustment of the courier's balance goes through payouts' own
 * protected use case, only ever by an admin (Fair Work). Notifications sends `delivery.incident.*`
 * webhooks to the merchant. Every rule is a panel setting (Settings > Incidents).
 */
@Module({
  imports: [DeliveryModule, BillingModule, PayoutsModule, ReportingModule],
  controllers: [AdminIncidentsController, CourierIncidentsController, MerchantIncidentsController],
  providers: [
    registerPermissions('incidents', INCIDENTS_PERMISSIONS),
    registerEvents('incidents', INCIDENTS_EVENTS),
    registerAuditActions('incidents', INCIDENTS_AUDIT_ACTIONS),
    PersistenceModule.outboxWriterFor('incidents'),
    PersistenceModule.auditWriterFor('incidents'),
    ...incidentsProviders,
    ...[
      ReportIncident,
      ReportIncidentAsCourier,
      ReportIncidentAsMerchant,
      ListIncidents,
      ViewIncident,
      ViewIncidentReport,
      ListCourierIncidents,
      ListMerchantIncidents,
      AssignIncident,
      AddIncidentNote,
      AddIncidentEvidence,
      ResolveIncident,
      CreditIncident,
      DecideIncidentCredit,
      CloseIncident,
      ReopenIncident,
      AdjustIncidentCourier,
    ].map((type) =>
      useCase(type as new (gate: UseCaseGate, deps: IncidentsDependencies) => unknown),
    ),
  ],
})
export class IncidentsModule {}

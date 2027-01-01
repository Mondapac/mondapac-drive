import type { FactoryProvider, Provider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { CLOCK } from '../../../platform/clock/clock.module';
import { OUTBOX_WRITER, type OutboxWriter } from '../../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  DELIVERY_REPOSITORY,
  MARKET_SETTINGS,
  PARCEL_CUSTODY,
  type DeliveryRepository,
  type MarketSettingsProvider,
  type ParcelCustodyRepository,
} from '../application/ports';
import {
  OverrideScanGuard,
  PurgeCustodyPoints,
  RecordParcelScans,
  SetParcels,
  ViewAssignmentParcels,
  ViewBookingLabels,
  ViewCustody,
  ViewParcelLabels,
  type CustodyDependencies,
} from '../application/use-cases/parcel-custody.use-case';
import { PrismaParcelCustodyRepository } from './prisma-parcel-custody.repository';

function custodyUseCase<U>(
  type: new (gate: UseCaseGate, deps: CustodyDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      DELIVERY_REPOSITORY,
      MARKET_SETTINGS,
      UNIT_OF_WORK,
      CLOCK,
      OUTBOX_WRITER,
      PARCEL_CUSTODY,
      ID_GENERATOR,
      AUDIT_WRITER,
    ],
    useFactory: (
      gate: UseCaseGate,
      deliveries: DeliveryRepository,
      markets: MarketSettingsProvider,
      unitOfWork: UnitOfWork,
      clock: Clock,
      outbox: OutboxWriter,
      custody: ParcelCustodyRepository,
      ids: IdGenerator,
      audit: AuditWriter,
    ) => new type(gate, { deliveries, markets, unitOfWork, clock, outbox, custody, ids, audit }),
  };
}

/** Parcel labels, scans and the chain of custody (package 93). */
export const parcelCustodyProviders: Provider[] = [
  {
    provide: PARCEL_CUSTODY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaParcelCustodyRepository(prisma),
  },
  custodyUseCase(ViewAssignmentParcels),
  custodyUseCase(RecordParcelScans),
  custodyUseCase(ViewCustody),
  custodyUseCase(OverrideScanGuard),
  custodyUseCase(ViewParcelLabels),
  custodyUseCase(ViewBookingLabels),
  custodyUseCase(PurgeCustodyPoints),
  custodyUseCase(SetParcels),
];

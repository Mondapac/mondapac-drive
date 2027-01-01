import type { FactoryProvider, Provider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { CLOCK } from '../../../platform/clock/clock.module';
import { OUTBOX_WRITER, type OutboxWriter } from '../../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/object-store';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  DELIVERY_REPOSITORY,
  DELIVERY_TERMS,
  MARKET_SETTINGS,
  type DeliveryRepository,
  type DeliveryTermsRepository,
  type MarketSettingsProvider,
} from '../application/ports';
import {
  DeliveryOrderGroupView,
  PurgeIdImages,
  RecordIdCheck,
  UploadIdImage,
  ViewAssignmentChecks,
  ViewDeliveryChecks,
  ViewIdImage,
  type ChecksDependencies,
} from '../application/use-cases/returns-verification.use-case';
import { PrismaDeliveryTermsRepository } from './prisma-delivery-terms.repository';

function checksUseCase<U>(
  type: new (gate: UseCaseGate, deps: ChecksDependencies) => U,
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
      DELIVERY_TERMS,
      ID_GENERATOR,
      AUDIT_WRITER,
      OBJECT_STORE,
    ],
    useFactory: (
      gate: UseCaseGate,
      deliveries: DeliveryRepository,
      markets: MarketSettingsProvider,
      unitOfWork: UnitOfWork,
      clock: Clock,
      outbox: OutboxWriter,
      terms: DeliveryTermsRepository,
      ids: IdGenerator,
      audit: AuditWriter,
      files: ObjectStore,
    ) =>
      new type(gate, { deliveries, markets, unitOfWork, clock, outbox, terms, ids, audit, files }),
  };
}

/** Returns, multi-seller orders and the ID check at the door (package 102). */
export const returnsVerificationProviders: Provider[] = [
  {
    provide: DELIVERY_TERMS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaDeliveryTermsRepository(prisma),
  },
  checksUseCase(ViewAssignmentChecks),
  checksUseCase(RecordIdCheck),
  checksUseCase(UploadIdImage),
  checksUseCase(ViewDeliveryChecks),
  checksUseCase(ViewIdImage),
  checksUseCase(PurgeIdImages),
  checksUseCase(DeliveryOrderGroupView),
];

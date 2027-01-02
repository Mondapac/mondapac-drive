import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule } from '../delivery';
import type { BillingDependencies } from './application/dependencies';
import {
  BILLING_SETTINGS,
  DELIVERY_FEES,
  FEE_LINE_REPOSITORY,
  STATEMENT_REPOSITORY,
  type BillingSettingsProvider,
  type DeliveryFees,
  type FeeLineRepository,
  type StatementRepository,
} from './application/ports';
import {
  RecordCancellationFee,
  RecordCredit,
  RecordDeliveryFee,
} from './application/use-cases/record-fee-lines.use-case';
import {
  ListMerchantFeeLines,
  ViewFeeLineNotice,
} from './application/use-cases/merchant-fee-lines.use-case';
import {
  IssueStatement,
  ListStatementLines,
  ListStatements,
  PrepareStatement,
  ViewStatement,
} from './application/use-cases/statements.use-case';
import { DeliveryCreditRoom } from './application/use-cases/credit-room.use-case';
import { BILLING_PERMISSIONS } from './contracts/permissions';
import { BILLING_AUDIT_ACTIONS } from './domain/audit-actions';
import { BILLING_EVENTS } from './domain/events';
import { billingProviders } from './infrastructure/billing-providers';
import { AdminBillingController } from './presentation/admin-billing.controller';
import { MerchantBillingController } from './presentation/merchant-billing.controller';
import { deliveryFeeSubscriptions } from './presentation/subscribers/delivery-fee.subscriptions';

/** The ports of {@link BillingDependencies}, in the order the factory receives them. */
const DEPENDENCY_TOKENS = [
  FEE_LINE_REPOSITORY,
  STATEMENT_REPOSITORY,
  DELIVERY_FEES,
  BILLING_SETTINGS,
  UNIT_OF_WORK,
  OUTBOX_WRITER,
  AUDIT_WRITER,
  CLOCK,
  ID_GENERATOR,
];

/** The provider of one use case: the gate and every billing port. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: BillingDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...DEPENDENCY_TOKENS],
    useFactory: (
      gate: UseCaseGate,
      lines: FeeLineRepository,
      statements: StatementRepository,
      deliveries: DeliveryFees,
      settings: BillingSettingsProvider,
      unitOfWork: UnitOfWork,
      outbox: OutboxWriter,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) =>
      new type(gate, {
        lines,
        statements,
        deliveries,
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
 * Billing (package 67): the settlement of Drive's delivery fees with the marketplace, the one
 * merchant. An append-only ledger of fee lines (a delivery fee when a delivery is delivered or
 * returned, a share of it when one is cancelled, a negative line for a credit request), and the
 * statements that gather a period's lines. The delivery subscribers run as the system actor and
 * record each line once; operators read statements and prepare drafts, and issuing one (a
 * protected key, audited) fixes its lines. Delivery's fee is read through its `system` read.
 */
@Module({
  imports: [DeliveryModule],
  controllers: [AdminBillingController, MerchantBillingController],
  // Incidents reads a delivery's credit room (handoff 92); notifications reads a recorded line
  // to tell the merchant (package 109).
  exports: [DeliveryCreditRoom, ViewFeeLineNotice],
  providers: [
    registerPermissions('billing', BILLING_PERMISSIONS),
    registerEvents('billing', BILLING_EVENTS),
    registerAuditActions('billing', BILLING_AUDIT_ACTIONS),
    PersistenceModule.outboxWriterFor('billing'),
    PersistenceModule.auditWriterFor('billing'),
    ...billingProviders,
    useCase(RecordDeliveryFee),
    useCase(RecordCancellationFee),
    useCase(RecordCredit),
    useCase(ListStatements),
    useCase(ViewStatement),
    useCase(ListStatementLines),
    useCase(PrepareStatement),
    useCase(IssueStatement),
    useCase(DeliveryCreditRoom),
    useCase(ListMerchantFeeLines),
    useCase(ViewFeeLineNotice),
    registerSubscriptionsFrom(
      'billing',
      [RecordDeliveryFee, RecordCancellationFee, RecordCredit],
      (fee: RecordDeliveryFee, cancellation: RecordCancellationFee, credit: RecordCredit) =>
        deliveryFeeSubscriptions(fee, cancellation, credit),
    ),
  ],
})
export class BillingModule {}

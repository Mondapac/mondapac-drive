import { Inject, Module, type FactoryProvider, type OnModuleInit } from '@nestjs/common';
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
import { CREDIT_HOLDS, type CreditHolds } from '../../platform/payments/credit-hold';
import { PAYMENT_GATEWAYS, type PaymentGateways } from '../../platform/payments/payment-gateways';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import {
  PAYMENT_SETTINGS,
  PAYMENTS_REPOSITORY,
  type PaymentSettingsProvider,
  type PaymentsDependencies,
  type PaymentsRepository,
} from './application/payments-ports';
import {
  ChargeStatementNow,
  DecidePaymentApproval,
  HandlePaymentWebhook,
  ListCharges,
  ListPaymentApprovals,
  PurgeProviderEvents,
  RequestMarkPaid,
  RequestRefund,
  RequestTermsChange,
  ReviewCreditHolds,
  RunDueCharges,
  SettleIssuedStatement,
  TopUpWallet,
  WithdrawPaymentApproval,
} from './application/use-cases/charges.use-case';
import {
  AttachPaymentMethod,
  ListPaymentAccounts,
  OpenPaymentAccount,
  RefreshPaymentMethods,
  RemovePaymentMethod,
  SetCreditHold,
  SetDefaultPaymentMethod,
  StartMethodSetup,
  ViewPaymentAccount,
} from './application/use-cases/mandates.use-case';
import { PAYMENT_AUDIT_ACTIONS } from './domain/payment-audit-actions';
import { PAYMENT_EVENTS } from './domain/payment-events';
import { RepositoryCreditHolds } from './infrastructure/payments-adapters';
import { AdminPaymentsController } from './presentation/admin-payments.controller';
import { PaymentWebhookController } from './presentation/payment-webhook.controller';
import {
  creditReviewJob,
  dueChargesJob,
  providerEventsPurgeJob,
} from './presentation/jobs/payments.jobs';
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
import { BILLING_PERMISSIONS } from './contracts/permissions';
import { BILLING_AUDIT_ACTIONS } from './domain/audit-actions';
import { BILLING_EVENTS } from './domain/events';
import { billingProviders } from './infrastructure/billing-providers';
import { AdminBillingController } from './presentation/admin-billing.controller';
import { MerchantBillingController } from './presentation/merchant-billing.controller';
import {
  deliveryFeeSubscriptions,
  statementIssuedSubscriptions,
} from './presentation/subscribers/delivery-fee.subscriptions';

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

/** The ports of {@link PaymentsDependencies}, in the order the factory receives them. */
const PAYMENT_TOKENS = [
  PAYMENTS_REPOSITORY,
  FEE_LINE_REPOSITORY,
  STATEMENT_REPOSITORY,
  PAYMENT_SETTINGS,
  PAYMENT_GATEWAYS,
  UNIT_OF_WORK,
  OUTBOX_WRITER,
  AUDIT_WRITER,
  CLOCK,
  ID_GENERATOR,
];

/** The provider of one payment use case (package 105): the gate and the payment ports. */
function paymentsUseCase<U>(
  type: new (gate: UseCaseGate, deps: PaymentsDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PAYMENT_TOKENS],
    useFactory: (
      gate: UseCaseGate,
      payments: PaymentsRepository,
      lines: FeeLineRepository,
      statements: StatementRepository,
      settings: PaymentSettingsProvider,
      gateways: PaymentGateways,
      unitOfWork: UnitOfWork,
      outbox: OutboxWriter,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) =>
      new type(gate, {
        payments,
        lines,
        statements,
        settings,
        gateways,
        unitOfWork,
        outbox,
        audit,
        clock,
        ids,
      }),
  };
}

const PAYMENT_USE_CASES = [
  ListPaymentAccounts,
  ViewPaymentAccount,
  OpenPaymentAccount,
  StartMethodSetup,
  AttachPaymentMethod,
  RefreshPaymentMethods,
  SetDefaultPaymentMethod,
  RemovePaymentMethod,
  SetCreditHold,
  ListCharges,
  ListPaymentApprovals,
  ChargeStatementNow,
  TopUpWallet,
  RequestRefund,
  RequestTermsChange,
  RequestMarkPaid,
  DecidePaymentApproval,
  WithdrawPaymentApproval,
  SettleIssuedStatement,
  RunDueCharges,
  ReviewCreditHolds,
  PurgeProviderEvents,
  HandlePaymentWebhook,
] as const;

/**
 * Billing (package 67): the settlement of Drive's delivery fees with the marketplace, the one
 * merchant. An append-only ledger of fee lines (a delivery fee when a delivery is delivered or
 * returned, a share of it when one is cancelled, a negative line for a credit request), and the
 * statements that gather a period's lines. The delivery subscribers run as the system actor and
 * record each line once; operators read statements and prepare drafts, and issuing one (a
 * protected key, audited) fixes its lines. Delivery's fee is read through its `system` read.
 *
 * Payments (package 105): a payment account per merchant on one of the Market's gateways
 * (platform/payments: Stripe, Square, the fake), saved methods, the automatic charge of an issued
 * statement (postpaid, with retries) or its payment from a prepaid wallet, top-ups, the credit
 * hold that stops new bookings (attached to platform's CreditHolds for delivery), two-admin
 * refunds, term changes and offline payments, and the gateways' signed webhooks.
 */
@Module({
  imports: [DeliveryModule],
  controllers: [
    AdminBillingController,
    MerchantBillingController,
    AdminPaymentsController,
    PaymentWebhookController,
  ],
  // Notifications reads a recorded line to tell the merchant (package 109).
  exports: [ViewFeeLineNotice],
  providers: [
    registerPermissions('billing', BILLING_PERMISSIONS),
    registerEvents('billing', [...BILLING_EVENTS, ...PAYMENT_EVENTS]),
    registerAuditActions('billing', [...BILLING_AUDIT_ACTIONS, ...PAYMENT_AUDIT_ACTIONS]),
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
    useCase(ListMerchantFeeLines),
    useCase(ViewFeeLineNotice),
    ...PAYMENT_USE_CASES.map((type) => paymentsUseCase<InstanceType<typeof type>>(type as never)),
    registerSubscriptionsFrom(
      'billing',
      [RecordDeliveryFee, RecordCancellationFee, RecordCredit, SettleIssuedStatement],
      (
        fee: RecordDeliveryFee,
        cancellation: RecordCancellationFee,
        credit: RecordCredit,
        settle: SettleIssuedStatement,
      ) => [
        ...deliveryFeeSubscriptions(fee, cancellation, credit),
        ...statementIssuedSubscriptions(settle),
      ],
    ),
    registerJobsFrom(
      'billing',
      [RunDueCharges, ReviewCreditHolds, PurgeProviderEvents],
      (run: RunDueCharges, review: ReviewCreditHolds, purge: PurgeProviderEvents) => [
        dueChargesJob(run),
        creditReviewJob(review),
        providerEventsPurgeJob(purge),
      ],
    ),
  ],
})
export class BillingModule implements OnModuleInit {
  constructor(
    @Inject(CREDIT_HOLDS) private readonly holds: CreditHolds,
    @Inject(PAYMENTS_REPOSITORY) private readonly payments: PaymentsRepository,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWork,
  ) {}

  /** Delivery asks billing before a booking through the platform seam (package 105). */
  onModuleInit(): void {
    this.holds.attach(new RepositoryCreditHolds(this.payments, this.unitOfWork));
  }
}

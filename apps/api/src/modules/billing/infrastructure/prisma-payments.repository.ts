import { Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { GatewayId, MethodKind } from '../../../platform/payments/payment-gateway';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  ApprovalFilter,
  ChargeFilter,
  PaymentsRepository,
} from '../application/payments-ports';
import type { ApprovalKind, ApprovalStatus, PaymentApproval } from '../domain/approval';
import type {
  Charge,
  ChargePurpose,
  ChargeStatus,
  ChargeVia,
  Refund,
  RefundStatus,
} from '../domain/charge';
import type {
  HoldReason,
  ManualHold,
  PaymentAccount,
  PaymentMethod,
  PaymentTerms,
} from '../domain/payment-account';
import type { WalletEntry, WalletEntryKind } from '../domain/wallet';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const optionalDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const optionalInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

const scopeOf = (market: MarketContext) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
});

type AccountRow = Prisma.BillingPaymentAccountGetPayload<object>;
type MethodRow = Prisma.BillingPaymentMethodGetPayload<object>;
type ChargeRow = Prisma.BillingChargeGetPayload<object>;
type RefundRow = Prisma.BillingRefundGetPayload<object>;
type EntryRow = Prisma.BillingWalletEntryGetPayload<object>;
type ApprovalRow = Prisma.BillingPaymentApprovalGetPayload<object>;

function accountOf(row: AccountRow): PaymentAccount {
  return {
    id: row.id,
    merchantId: row.merchantId,
    gateway: row.gateway as GatewayId,
    customerRef: row.customerRef,
    currency: row.currency,
    terms: row.terms as PaymentTerms,
    termsDays: row.termsDays,
    creditLimit: row.creditLimit,
    autoCharge: row.autoCharge,
    defaultMethodId: row.defaultMethodId,
    manualHold: row.manualHold as ManualHold,
    manualHoldReason: row.manualHoldReason,
    ruleHold: row.ruleHold as HoldReason | null,
    held: row.held,
    heldSince: optionalInstant(row.heldSince),
    reviewedAt: optionalInstant(row.reviewedAt),
    createdAt: toInstant(row.createdAt),
    updatedAt: toInstant(row.updatedAt),
    version: row.version,
  };
}

function accountColumns(account: PaymentAccount) {
  return {
    gateway: account.gateway,
    customerRef: account.customerRef,
    terms: account.terms,
    termsDays: account.termsDays,
    creditLimit: account.creditLimit,
    autoCharge: account.autoCharge,
    defaultMethodId: account.defaultMethodId,
    manualHold: account.manualHold,
    manualHoldReason: account.manualHoldReason,
    ruleHold: account.ruleHold,
    held: account.held,
    heldSince: optionalDate(account.heldSince),
    reviewedAt: optionalDate(account.reviewedAt),
    updatedAt: toDate(account.updatedAt),
    version: account.version,
  };
}

function methodOf(row: MethodRow): PaymentMethod {
  return {
    id: row.id,
    accountId: row.accountId,
    ref: row.ref,
    kind: row.kind as MethodKind,
    brand: row.brand,
    last4: row.last4,
    expMonth: row.expMonth,
    expYear: row.expYear,
    createdAt: toInstant(row.createdAt),
    removedAt: optionalInstant(row.removedAt),
  };
}

function chargeOf(row: ChargeRow): Charge {
  return {
    id: row.id,
    accountId: row.accountId,
    merchantId: row.merchantId,
    purpose: row.purpose as ChargePurpose,
    statementId: row.statementId,
    amount: row.amount,
    currency: row.currency,
    via: row.via as ChargeVia,
    gateway: row.gateway as GatewayId | null,
    methodId: row.methodId,
    status: row.status as ChargeStatus,
    attempts: row.attempts,
    nextAttemptAt: optionalInstant(row.nextAttemptAt),
    chargeRef: row.chargeRef,
    failureCode: row.failureCode,
    extraChargeRef: row.extraChargeRef,
    refunded: row.refunded,
    requestedBy: row.requestedBy,
    reference: row.reference,
    createdAt: toInstant(row.createdAt),
    updatedAt: toInstant(row.updatedAt),
    settledAt: optionalInstant(row.settledAt),
    version: row.version,
  };
}

function refundOf(row: RefundRow): Refund {
  return {
    id: row.id,
    chargeId: row.chargeId,
    merchantId: row.merchantId,
    amount: row.amount,
    currency: row.currency,
    status: row.status as RefundStatus,
    refundRef: row.refundRef,
    failureCode: row.failureCode,
    reason: row.reason,
    requestedBy: row.requestedBy,
    approvedBy: row.approvedBy,
    createdAt: toInstant(row.createdAt),
    updatedAt: toInstant(row.updatedAt),
    version: row.version,
  };
}

function entryOf(row: EntryRow): WalletEntry {
  return {
    id: row.id,
    accountId: row.accountId,
    merchantId: row.merchantId,
    kind: row.kind as WalletEntryKind,
    amount: row.amount,
    currency: row.currency,
    sourceId: row.sourceId,
    occurredAt: toInstant(row.occurredAt),
  };
}

function approvalOf(row: ApprovalRow): PaymentApproval {
  const payload =
    typeof row.payload === 'object' && row.payload !== null && !Array.isArray(row.payload)
      ? (row.payload as Record<string, string | number | boolean>)
      : {};
  return {
    id: row.id,
    kind: row.kind as ApprovalKind,
    merchantId: row.merchantId,
    targetId: row.targetId,
    payload,
    reason: row.reason,
    status: row.status as ApprovalStatus,
    requestedBy: row.requestedBy,
    requestedAt: toInstant(row.requestedAt),
    decidedBy: row.decidedBy,
    decidedAt: optionalInstant(row.decidedAt),
    decisionNote: row.decisionNote,
    version: row.version,
  };
}

/** {@link PaymentsRepository} on billing's payment tables, through the open unit's guarded client. */
export class PrismaPaymentsRepository implements PaymentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async accountOf(market: MarketContext, merchantId: string) {
    const row = await this.prisma
      .tx(market)
      .billingPaymentAccount.findFirst({ where: { ...scopeOf(market), merchantId } });
    return row === null ? undefined : accountOf(row);
  }

  async accountById(market: MarketContext, id: string) {
    const row = await this.prisma
      .tx(market)
      .billingPaymentAccount.findFirst({ where: { ...scopeOf(market), id } });
    return row === null ? undefined : accountOf(row);
  }

  async accountByCustomer(market: MarketContext, gateway: GatewayId, customerRef: string) {
    const row = await this.prisma
      .tx(market)
      .billingPaymentAccount.findFirst({ where: { ...scopeOf(market), gateway, customerRef } });
    return row === null ? undefined : accountOf(row);
  }

  async listAccounts(
    market: MarketContext,
    filter: { readonly held?: boolean; readonly limit: number },
  ) {
    const rows = await this.prisma.tx(market).billingPaymentAccount.findMany({
      where: { ...scopeOf(market), ...(filter.held === undefined ? {} : { held: filter.held }) },
      orderBy: [{ held: 'desc' }, { merchantId: 'asc' }],
      take: filter.limit,
    });
    return rows.map(accountOf);
  }

  async accountsToReview(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).billingPaymentAccount.findMany({
      where: scopeOf(market),
      orderBy: [{ reviewedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(accountOf);
  }

  async insertAccount(market: MarketContext, account: PaymentAccount) {
    const created = await this.prisma.tx(market).billingPaymentAccount.createMany({
      data: [
        {
          ...scopeOf(market),
          id: account.id,
          merchantId: account.merchantId,
          currency: account.currency,
          createdAt: toDate(account.createdAt),
          ...accountColumns(account),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async saveAccount(market: MarketContext, account: PaymentAccount) {
    const updated = await this.prisma.tx(market).billingPaymentAccount.updateMany({
      where: { ...scopeOf(market), id: account.id, version: account.version - 1 },
      data: accountColumns(account),
    });
    if (updated.count !== 1) throw new StaleAggregateError('payment-account', account.id);
  }

  async methodsOf(market: MarketContext, accountId: string, withRemoved = false) {
    const rows = await this.prisma.tx(market).billingPaymentMethod.findMany({
      where: { ...scopeOf(market), accountId, ...(withRemoved ? {} : { removedAt: null }) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    return rows.map(methodOf);
  }

  async keepMethod(market: MarketContext, method: PaymentMethod) {
    const db = this.prisma.tx(market).billingPaymentMethod;
    const shown = {
      brand: method.brand,
      last4: method.last4,
      expMonth: method.expMonth,
      expYear: method.expYear,
    };
    await db.createMany({
      data: [
        {
          ...scopeOf(market),
          id: method.id,
          accountId: method.accountId,
          ref: method.ref,
          kind: method.kind,
          ...shown,
          createdAt: toDate(method.createdAt),
          removedAt: null,
        },
      ],
      skipDuplicates: true,
    });
    await db.updateMany({
      where: { ...scopeOf(market), accountId: method.accountId, ref: method.ref },
      data: { ...shown, removedAt: null },
    });
    const row = await db.findFirst({
      where: { ...scopeOf(market), accountId: method.accountId, ref: method.ref },
    });
    if (row === null) throw new Error('billing: a kept payment method is missing');
    return methodOf(row);
  }

  async removeMethod(market: MarketContext, id: string, at: Temporal.Instant) {
    await this.prisma.tx(market).billingPaymentMethod.updateMany({
      where: { ...scopeOf(market), id, removedAt: null },
      data: { removedAt: toDate(at) },
    });
  }

  async insertCharge(market: MarketContext, charge: Charge) {
    const created = await this.prisma.tx(market).billingCharge.createMany({
      data: [
        {
          ...scopeOf(market),
          id: charge.id,
          accountId: charge.accountId,
          merchantId: charge.merchantId,
          purpose: charge.purpose,
          statementId: charge.statementId,
          amount: charge.amount,
          currency: charge.currency,
          via: charge.via,
          gateway: charge.gateway,
          methodId: charge.methodId,
          requestedBy: charge.requestedBy,
          reference: charge.reference,
          createdAt: toDate(charge.createdAt),
          ...chargeColumns(charge),
        },
      ],
      // The partial unique index keeps one live or paid charge per statement.
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async saveCharge(market: MarketContext, charge: Charge) {
    const updated = await this.prisma.tx(market).billingCharge.updateMany({
      where: { ...scopeOf(market), id: charge.id, version: charge.version - 1 },
      data: chargeColumns(charge),
    });
    if (updated.count !== 1) throw new StaleAggregateError('charge', charge.id);
  }

  async chargeById(market: MarketContext, id: string) {
    const row = await this.prisma
      .tx(market)
      .billingCharge.findFirst({ where: { ...scopeOf(market), id } });
    return row === null ? undefined : chargeOf(row);
  }

  async chargeByRef(market: MarketContext, ref: string) {
    const row = await this.prisma.tx(market).billingCharge.findFirst({
      where: { ...scopeOf(market), chargeRef: ref },
      orderBy: { createdAt: 'desc' },
    });
    return row === null ? undefined : chargeOf(row);
  }

  async charges(market: MarketContext, filter: ChargeFilter) {
    const rows = await this.prisma.tx(market).billingCharge.findMany({
      where: {
        ...scopeOf(market),
        ...(filter.merchantId === undefined ? {} : { merchantId: filter.merchantId }),
        ...(filter.status === undefined ? {} : { status: filter.status }),
        ...(filter.overpaid === true ? { extraChargeRef: { not: null } } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(chargeOf);
  }

  async dueCharges(
    market: MarketContext,
    now: Temporal.Instant,
    stuckBefore: Temporal.Instant,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).billingCharge.findMany({
      where: {
        ...scopeOf(market),
        via: 'gateway',
        OR: [
          { status: 'scheduled', nextAttemptAt: { lte: toDate(now) } },
          { status: 'sending', updatedAt: { lt: toDate(stuckBefore) } },
        ],
      },
      orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(chargeOf);
  }

  async processingCharges(market: MarketContext, before: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).billingCharge.findMany({
      where: { ...scopeOf(market), status: 'processing', updatedAt: { lt: toDate(before) } },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(chargeOf);
  }

  async statementCharges(market: MarketContext, statementIds: readonly string[]) {
    if (statementIds.length === 0) return [];
    const rows = await this.prisma.tx(market).billingCharge.findMany({
      where: { ...scopeOf(market), statementId: { in: [...statementIds] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 2000,
    });
    return rows.map(chargeOf);
  }

  async insertRefund(market: MarketContext, refund: Refund) {
    await this.prisma.tx(market).billingRefund.createMany({
      data: [
        {
          ...scopeOf(market),
          id: refund.id,
          chargeId: refund.chargeId,
          merchantId: refund.merchantId,
          amount: refund.amount,
          currency: refund.currency,
          reason: refund.reason,
          requestedBy: refund.requestedBy,
          approvedBy: refund.approvedBy,
          createdAt: toDate(refund.createdAt),
          ...refundColumns(refund),
        },
      ],
    });
  }

  async saveRefund(market: MarketContext, refund: Refund) {
    const updated = await this.prisma.tx(market).billingRefund.updateMany({
      where: { ...scopeOf(market), id: refund.id, version: refund.version - 1 },
      data: refundColumns(refund),
    });
    if (updated.count !== 1) throw new StaleAggregateError('refund', refund.id);
  }

  async refundByRef(market: MarketContext, ref: string) {
    const row = await this.prisma
      .tx(market)
      .billingRefund.findFirst({ where: { ...scopeOf(market), refundRef: ref } });
    return row === null ? undefined : refundOf(row);
  }

  async refundsOf(market: MarketContext, chargeId: string) {
    const rows = await this.prisma.tx(market).billingRefund.findMany({
      where: { ...scopeOf(market), chargeId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return rows.map(refundOf);
  }

  async addWalletEntry(market: MarketContext, entry: WalletEntry) {
    const created = await this.prisma.tx(market).billingWalletEntry.createMany({
      data: [
        {
          ...scopeOf(market),
          id: entry.id,
          accountId: entry.accountId,
          merchantId: entry.merchantId,
          kind: entry.kind,
          amount: entry.amount,
          currency: entry.currency,
          sourceId: entry.sourceId,
          occurredAt: toDate(entry.occurredAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async walletBalance(market: MarketContext, accountId: string) {
    const sum = await this.prisma.tx(market).billingWalletEntry.aggregate({
      where: { ...scopeOf(market), accountId },
      _sum: { amount: true },
    });
    return sum._sum.amount ?? 0n;
  }

  async walletEntries(market: MarketContext, accountId: string, limit: number) {
    const rows = await this.prisma.tx(market).billingWalletEntry.findMany({
      where: { ...scopeOf(market), accountId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(entryOf);
  }

  async insertApproval(market: MarketContext, approval: PaymentApproval) {
    await this.prisma.tx(market).billingPaymentApproval.createMany({
      data: [
        {
          ...scopeOf(market),
          id: approval.id,
          kind: approval.kind,
          merchantId: approval.merchantId,
          targetId: approval.targetId,
          payload: approval.payload,
          reason: approval.reason,
          requestedBy: approval.requestedBy,
          requestedAt: toDate(approval.requestedAt),
          ...approvalColumns(approval),
        },
      ],
    });
  }

  async saveApproval(market: MarketContext, approval: PaymentApproval) {
    const updated = await this.prisma.tx(market).billingPaymentApproval.updateMany({
      where: { ...scopeOf(market), id: approval.id, version: approval.version - 1 },
      data: approvalColumns(approval),
    });
    if (updated.count !== 1) throw new StaleAggregateError('payment-approval', approval.id);
  }

  async approvalById(market: MarketContext, id: string) {
    const row = await this.prisma
      .tx(market)
      .billingPaymentApproval.findFirst({ where: { ...scopeOf(market), id } });
    return row === null ? undefined : approvalOf(row);
  }

  async approvals(market: MarketContext, filter: ApprovalFilter) {
    const rows = await this.prisma.tx(market).billingPaymentApproval.findMany({
      where: {
        ...scopeOf(market),
        ...(filter.status === undefined ? {} : { status: filter.status }),
        ...(filter.merchantId === undefined ? {} : { merchantId: filter.merchantId }),
      },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(approvalOf);
  }

  async pendingFor(market: MarketContext, targetId: string, kind: ApprovalKind) {
    const rows = await this.prisma.tx(market).billingPaymentApproval.findMany({
      where: { ...scopeOf(market), targetId, kind, status: 'pending' },
      take: 100,
    });
    return rows.map(approvalOf);
  }

  async recordProviderEvent(
    market: MarketContext,
    event: {
      readonly gateway: GatewayId;
      readonly eventId: string;
      readonly type: string;
      readonly at: Temporal.Instant;
    },
  ) {
    const created = await this.prisma.tx(market).billingProviderEvent.createMany({
      data: [
        {
          ...scopeOf(market),
          gateway: event.gateway,
          eventId: event.eventId,
          type: event.type,
          receivedAt: toDate(event.at),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async purgeProviderEvents(market: MarketContext, before: Temporal.Instant) {
    const deleted = await this.prisma.tx(market).billingProviderEvent.deleteMany({
      where: { ...scopeOf(market), receivedAt: { lt: toDate(before) } },
    });
    return deleted.count;
  }
}

function chargeColumns(charge: Charge) {
  return {
    status: charge.status,
    attempts: charge.attempts,
    nextAttemptAt: optionalDate(charge.nextAttemptAt),
    chargeRef: charge.chargeRef,
    failureCode: charge.failureCode,
    extraChargeRef: charge.extraChargeRef,
    refunded: charge.refunded,
    updatedAt: toDate(charge.updatedAt),
    settledAt: optionalDate(charge.settledAt),
    version: charge.version,
  };
}

function refundColumns(refund: Refund) {
  return {
    status: refund.status,
    refundRef: refund.refundRef,
    failureCode: refund.failureCode,
    updatedAt: toDate(refund.updatedAt),
    version: refund.version,
  };
}

function approvalColumns(approval: PaymentApproval) {
  return {
    status: approval.status,
    decidedBy: approval.decidedBy,
    decidedAt: optionalDate(approval.decidedAt),
    decisionNote: approval.decisionNote,
    version: approval.version,
  };
}

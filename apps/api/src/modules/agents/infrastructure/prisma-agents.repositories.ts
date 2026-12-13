import { money, Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  AgentRepository,
  CodeRepository,
  CommissionRepository,
  LineQuery,
  ReferralQuery,
  ReferralRepository,
  StatementQuery,
} from '../application/ports';
import type { Agent, AgentStatus } from '../domain/agent';
import type { CodeStatus, ContactKind, StoredCodeStatus, VerificationCode } from '../domain/codes';
import type { CommissionLine, DriverDelivery } from '../domain/commission';
import type { Period } from '../domain/periods';
import type { RateChange } from '../domain/rates';
import type { Referral, ReferralEndReason, ReferralSource } from '../domain/referral';
import type { Statement, StatementStatus } from '../domain/statement';

// The agent hub's tables through the open unit's guarded client: every `where` and every row
// pins the unit's Market and tenant. Lists page by id (UUIDv7, so newest first is id order).

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);
const maybeDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);

const scope = (market: MarketContext) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
});

/** `id < after` for a page after the cursor `after` (newest first). */
const before = (after: string | undefined) => (after === undefined ? {} : { id: { lt: after } });

// ------------------------------------------------------------------------------------- agents

interface AgentRow {
  id: string;
  accountId: string;
  status: string;
  codeId: string;
  referralCode: string;
  payoutAccountId: string | null;
  payoutReady: boolean;
  joinedAt: Date;
  statusChangedAt: Date;
  version: number;
}

const readAgent = (row: AgentRow): Agent =>
  Object.freeze({
    id: row.id as Id<'Agent'>,
    accountId: row.accountId,
    status: row.status as AgentStatus,
    codeId: row.codeId as Id<'VerificationCode'>,
    referralCode: row.referralCode,
    payoutAccountId: row.payoutAccountId,
    payoutReady: row.payoutReady,
    joinedAt: toInstant(row.joinedAt),
    statusChangedAt: toInstant(row.statusChangedAt),
    version: row.version,
  });

const AGENT = {
  id: true,
  accountId: true,
  status: true,
  codeId: true,
  referralCode: true,
  payoutAccountId: true,
  payoutReady: true,
  joinedAt: true,
  statusChangedAt: true,
  version: true,
} as const;

interface RateRow {
  id: string;
  agentId: string;
  rateBps: number;
  effectiveFrom: Date;
  setAt: Date;
  setByAccountId: string | null;
}

const readRate = (row: RateRow): RateChange =>
  Object.freeze({
    id: row.id as Id<'AgentRate'>,
    agentId: row.agentId as Id<'Agent'>,
    rateBps: row.rateBps,
    effectiveFrom: toInstant(row.effectiveFrom),
    setAt: toInstant(row.setAt),
    setByAccountId: row.setByAccountId,
  });

export class PrismaAgentRepository implements AgentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, agent: Agent): Promise<void> {
    await this.prisma.tx(market).agentsAgent.create({
      data: {
        ...scope(market),
        id: agent.id,
        accountId: agent.accountId,
        status: agent.status,
        codeId: agent.codeId,
        referralCode: agent.referralCode,
        payoutAccountId: agent.payoutAccountId,
        payoutReady: agent.payoutReady,
        joinedAt: toDate(agent.joinedAt),
        statusChangedAt: toDate(agent.statusChangedAt),
        version: agent.version,
      },
    });
  }

  async findById(market: MarketContext, id: Id<'Agent'>): Promise<Agent | null> {
    const row = await this.prisma.tx(market).agentsAgent.findFirst({
      where: { ...scope(market), id },
      select: AGENT,
    });
    return row === null ? null : readAgent(row);
  }

  async findByAccount(market: MarketContext, accountId: string): Promise<Agent | null> {
    const row = await this.prisma.tx(market).agentsAgent.findFirst({
      where: { ...scope(market), accountId },
      select: AGENT,
    });
    return row === null ? null : readAgent(row);
  }

  async findByReferralCode(market: MarketContext, referralCode: string): Promise<Agent | null> {
    const row = await this.prisma.tx(market).agentsAgent.findFirst({
      where: { ...scope(market), referralCode },
      select: AGENT,
    });
    return row === null ? null : readAgent(row);
  }

  async save(market: MarketContext, agent: Agent, readVersion: number): Promise<void> {
    const updated = await this.prisma.tx(market).agentsAgent.updateMany({
      where: { ...scope(market), id: agent.id, version: readVersion },
      data: {
        status: agent.status,
        payoutAccountId: agent.payoutAccountId,
        payoutReady: agent.payoutReady,
        statusChangedAt: toDate(agent.statusChangedAt),
        version: agent.version,
      },
    });
    if (updated.count !== 1) throw new StaleAggregateError('agent', agent.id);
  }

  async list(
    market: MarketContext,
    query: { readonly status?: AgentStatus; readonly after?: string; readonly limit: number },
  ): Promise<Agent[]> {
    const rows = await this.prisma.tx(market).agentsAgent.findMany({
      where: {
        ...scope(market),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...before(query.after),
      },
      orderBy: { id: 'desc' },
      take: query.limit,
      select: AGENT,
    });
    return rows.map(readAgent);
  }

  async addRate(market: MarketContext, rate: RateChange): Promise<void> {
    await this.prisma.tx(market).agentsRate.create({
      data: {
        ...scope(market),
        id: rate.id,
        agentId: rate.agentId,
        rateBps: rate.rateBps,
        effectiveFrom: toDate(rate.effectiveFrom),
        setAt: toDate(rate.setAt),
        setByAccountId: rate.setByAccountId,
      },
    });
  }

  async ratesOf(
    market: MarketContext,
    agentIds: readonly string[],
  ): Promise<Map<string, RateChange[]>> {
    const rates = new Map<string, RateChange[]>(agentIds.map((id) => [id, []]));
    if (agentIds.length === 0) return rates;
    const rows = await this.prisma.tx(market).agentsRate.findMany({
      where: { ...scope(market), agentId: { in: [...agentIds] } },
      orderBy: [{ effectiveFrom: 'asc' }, { setAt: 'asc' }],
      select: {
        id: true,
        agentId: true,
        rateBps: true,
        effectiveFrom: true,
        setAt: true,
        setByAccountId: true,
      },
    });
    for (const row of rows) rates.get(row.agentId)?.push(readRate(row));
    return rates;
  }
}

// -------------------------------------------------------------------------------------- codes

interface CodeRow {
  id: string;
  codeHash: Uint8Array;
  contactKind: string;
  contactHash: Uint8Array;
  contactHint: string;
  rateBps: number | null;
  status: string;
  issuedByAccountId: string;
  issuedAt: Date;
  expiresAt: Date;
  reservedUntil: Date | null;
  reservationId: string | null;
  redeemedAt: Date | null;
  agentId: string | null;
  revokedAt: Date | null;
  revokedByAccountId: string | null;
  version: number;
}

const readCode = (row: CodeRow): VerificationCode =>
  Object.freeze({
    id: row.id as Id<'VerificationCode'>,
    codeHash: new Uint8Array(row.codeHash),
    contactKind: row.contactKind as ContactKind,
    contactHash: new Uint8Array(row.contactHash),
    contactHint: row.contactHint,
    rateBps: row.rateBps,
    status: row.status as StoredCodeStatus,
    issuedByAccountId: row.issuedByAccountId,
    issuedAt: toInstant(row.issuedAt),
    expiresAt: toInstant(row.expiresAt),
    reservedUntil: maybeInstant(row.reservedUntil),
    reservationId: row.reservationId,
    redeemedAt: maybeInstant(row.redeemedAt),
    agentId: row.agentId as Id<'Agent'> | null,
    revokedAt: maybeInstant(row.revokedAt),
    revokedByAccountId: row.revokedByAccountId,
    version: row.version,
  });

const CODE = {
  id: true,
  codeHash: true,
  contactKind: true,
  contactHash: true,
  contactHint: true,
  rateBps: true,
  status: true,
  issuedByAccountId: true,
  issuedAt: true,
  expiresAt: true,
  reservedUntil: true,
  reservationId: true,
  redeemedAt: true,
  agentId: true,
  revokedAt: true,
  revokedByAccountId: true,
  version: true,
} as const;

export class PrismaCodeRepository implements CodeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, code: VerificationCode): Promise<void> {
    await this.prisma.tx(market).agentsCode.create({
      data: {
        ...scope(market),
        id: code.id,
        codeHash: Buffer.from(code.codeHash),
        contactKind: code.contactKind,
        contactHash: Buffer.from(code.contactHash),
        contactHint: code.contactHint,
        rateBps: code.rateBps,
        status: code.status,
        issuedByAccountId: code.issuedByAccountId,
        issuedAt: toDate(code.issuedAt),
        expiresAt: toDate(code.expiresAt),
        reservedUntil: maybeDate(code.reservedUntil),
        reservationId: code.reservationId,
        redeemedAt: maybeDate(code.redeemedAt),
        agentId: code.agentId,
        revokedAt: maybeDate(code.revokedAt),
        revokedByAccountId: code.revokedByAccountId,
        version: code.version,
      },
    });
  }

  async findById(
    market: MarketContext,
    id: Id<'VerificationCode'>,
  ): Promise<VerificationCode | null> {
    const row = await this.prisma.tx(market).agentsCode.findFirst({
      where: { ...scope(market), id },
      select: CODE,
    });
    return row === null ? null : readCode(row);
  }

  async findByHash(market: MarketContext, codeHash: Uint8Array): Promise<VerificationCode | null> {
    const row = await this.prisma.tx(market).agentsCode.findFirst({
      where: { ...scope(market), codeHash: Buffer.from(codeHash) },
      select: CODE,
    });
    return row === null ? null : readCode(row);
  }

  async save(market: MarketContext, code: VerificationCode, readVersion: number): Promise<void> {
    const updated = await this.prisma.tx(market).agentsCode.updateMany({
      where: { ...scope(market), id: code.id, version: readVersion },
      data: {
        status: code.status,
        reservedUntil: maybeDate(code.reservedUntil),
        reservationId: code.reservationId,
        redeemedAt: maybeDate(code.redeemedAt),
        agentId: code.agentId,
        revokedAt: maybeDate(code.revokedAt),
        revokedByAccountId: code.revokedByAccountId,
        version: code.version,
      },
    });
    if (updated.count !== 1) throw new StaleAggregateError('verification-code', code.id);
  }

  async list(
    market: MarketContext,
    query: {
      readonly status?: CodeStatus;
      readonly now: Temporal.Instant;
      readonly after?: string;
      readonly limit: number;
    },
  ): Promise<VerificationCode[]> {
    const now = toDate(query.now);
    const status =
      query.status === undefined
        ? {}
        : query.status === 'expired'
          ? { status: 'issued', expiresAt: { lte: now } }
          : query.status === 'issued'
            ? { status: 'issued', expiresAt: { gt: now } }
            : { status: query.status };
    const rows = await this.prisma.tx(market).agentsCode.findMany({
      where: { ...scope(market), ...status, ...before(query.after) },
      orderBy: { id: 'desc' },
      take: query.limit,
      select: CODE,
    });
    return rows.map(readCode);
  }
}

// ---------------------------------------------------------------------------------- referrals

interface ReferralRow {
  id: string;
  agentId: string;
  courierId: string;
  source: string;
  startsAt: Date;
  deliveries: number;
  qualifyingDeliveries: number;
  qualifiedAt: Date | null;
  commissionEndsAt: Date | null;
  createdByAccountId: string;
  createdAt: Date;
  endedAt: Date | null;
  endReason: string | null;
  endedByAccountId: string | null;
  version: number;
}

const readReferral = (row: ReferralRow): Referral =>
  Object.freeze({
    id: row.id as Id<'Referral'>,
    agentId: row.agentId as Id<'Agent'>,
    courierId: row.courierId,
    source: row.source as ReferralSource,
    startsAt: toInstant(row.startsAt),
    deliveries: row.deliveries,
    qualifyingDeliveries: row.qualifyingDeliveries,
    qualifiedAt: maybeInstant(row.qualifiedAt),
    commissionEndsAt: maybeInstant(row.commissionEndsAt),
    createdByAccountId: row.createdByAccountId,
    createdAt: toInstant(row.createdAt),
    endedAt: maybeInstant(row.endedAt),
    endReason: row.endReason as ReferralEndReason | null,
    endedByAccountId: row.endedByAccountId,
    version: row.version,
  });

const REFERRAL = {
  id: true,
  agentId: true,
  courierId: true,
  source: true,
  startsAt: true,
  deliveries: true,
  qualifyingDeliveries: true,
  qualifiedAt: true,
  commissionEndsAt: true,
  createdByAccountId: true,
  createdAt: true,
  endedAt: true,
  endReason: true,
  endedByAccountId: true,
  version: true,
} as const;

export class PrismaReferralRepository implements ReferralRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, referral: Referral): Promise<void> {
    await this.prisma.tx(market).agentsReferral.create({
      data: {
        ...scope(market),
        id: referral.id,
        agentId: referral.agentId,
        courierId: referral.courierId,
        source: referral.source,
        startsAt: toDate(referral.startsAt),
        deliveries: referral.deliveries,
        qualifyingDeliveries: referral.qualifyingDeliveries,
        qualifiedAt: maybeDate(referral.qualifiedAt),
        commissionEndsAt: maybeDate(referral.commissionEndsAt),
        createdByAccountId: referral.createdByAccountId,
        createdAt: toDate(referral.createdAt),
        endedAt: maybeDate(referral.endedAt),
        endReason: referral.endReason,
        endedByAccountId: referral.endedByAccountId,
        version: referral.version,
      },
    });
  }

  async findById(market: MarketContext, id: Id<'Referral'>): Promise<Referral | null> {
    const row = await this.prisma.tx(market).agentsReferral.findFirst({
      where: { ...scope(market), id },
      select: REFERRAL,
    });
    return row === null ? null : readReferral(row);
  }

  async save(market: MarketContext, referral: Referral, readVersion: number): Promise<void> {
    const updated = await this.prisma.tx(market).agentsReferral.updateMany({
      where: { ...scope(market), id: referral.id, version: readVersion },
      data: {
        deliveries: referral.deliveries,
        qualifiedAt: maybeDate(referral.qualifiedAt),
        commissionEndsAt: maybeDate(referral.commissionEndsAt),
        endedAt: maybeDate(referral.endedAt),
        endReason: referral.endReason,
        endedByAccountId: referral.endedByAccountId,
        version: referral.version,
      },
    });
    if (updated.count !== 1) throw new StaleAggregateError('referral', referral.id);
  }

  async ofCourier(market: MarketContext, courierId: string): Promise<Referral[]> {
    const rows = await this.prisma.tx(market).agentsReferral.findMany({
      where: { ...scope(market), courierId },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      select: REFERRAL,
    });
    return rows.map(readReferral);
  }

  async list(market: MarketContext, query: ReferralQuery): Promise<Referral[]> {
    const rows = await this.prisma.tx(market).agentsReferral.findMany({
      where: {
        ...scope(market),
        ...(query.agentId === undefined ? {} : { agentId: query.agentId }),
        ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
        ...(query.active === undefined
          ? {}
          : query.active
            ? { endedAt: null }
            : { endedAt: { not: null } }),
        ...before(query.after),
      },
      orderBy: { id: 'desc' },
      take: query.limit,
      select: REFERRAL,
    });
    return rows.map(readReferral);
  }

  async markDelivered(
    market: MarketContext,
    courierId: string,
    at: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).agentsCourierActivity.createMany({
      data: [{ ...scope(market), courierId, firstDeliveredAt: toDate(at) }],
      skipDuplicates: true,
    });
  }

  async hasDelivered(market: MarketContext, courierId: string): Promise<boolean> {
    const row = await this.prisma.tx(market).agentsCourierActivity.findFirst({
      where: { ...scope(market), courierId },
      select: { courierId: true },
    });
    return row !== null;
  }

  async activeCounts(
    market: MarketContext,
    agentIds: readonly string[],
  ): Promise<Map<string, number>> {
    if (agentIds.length === 0) return new Map();
    const groups = await this.prisma.tx(market).agentsReferral.groupBy({
      by: ['agentId'],
      where: { ...scope(market), agentId: { in: [...agentIds] }, endedAt: null },
      _count: { _all: true },
      orderBy: { agentId: 'asc' },
    });
    return new Map(groups.map((group) => [group.agentId, group._count._all]));
  }
}

// -------------------------------------------------------------------- deliveries and lines

interface LineRow {
  id: string;
  deliveryId: string;
  agentId: string;
  referralId: string;
  courierId: string;
  earningAmount: bigint;
  rateBps: number;
  commissionAmount: bigint;
  currency: string;
  occurredAt: Date;
  recordedAt: Date;
  statementId: string | null;
}

const readLine = (row: LineRow): CommissionLine =>
  Object.freeze({
    id: row.id as Id<'CommissionLine'>,
    deliveryId: row.deliveryId,
    agentId: row.agentId as Id<'Agent'>,
    referralId: row.referralId as Id<'Referral'>,
    courierId: row.courierId,
    driverEarning: money(row.earningAmount, row.currency),
    rateBps: row.rateBps,
    commission: money(row.commissionAmount, row.currency),
    occurredAt: toInstant(row.occurredAt),
    recordedAt: toInstant(row.recordedAt),
    statementId: row.statementId as Id<'Statement'> | null,
  });

const LINE = {
  id: true,
  deliveryId: true,
  agentId: true,
  referralId: true,
  courierId: true,
  earningAmount: true,
  rateBps: true,
  commissionAmount: true,
  currency: true,
  occurredAt: true,
  recordedAt: true,
  statementId: true,
} as const;

interface StatementRow {
  id: string;
  agentId: string;
  period: string;
  totalAmount: bigint;
  currency: string;
  lineCount: number;
  status: string;
  createdAt: Date;
  createdByAccountId: string;
  approvedAt: Date | null;
  approvedByAccountId: string | null;
  paidAt: Date | null;
  paidByAccountId: string | null;
  paymentReference: string | null;
  payoutError: string | null;
  version: number;
}

const readStatement = (row: StatementRow): Statement =>
  Object.freeze({
    id: row.id as Id<'Statement'>,
    agentId: row.agentId as Id<'Agent'>,
    period: row.period as Period,
    total: money(row.totalAmount, row.currency),
    lineCount: row.lineCount,
    status: row.status as StatementStatus,
    createdAt: toInstant(row.createdAt),
    createdByAccountId: row.createdByAccountId,
    approvedAt: maybeInstant(row.approvedAt),
    approvedByAccountId: row.approvedByAccountId,
    paidAt: maybeInstant(row.paidAt),
    paidByAccountId: row.paidByAccountId,
    paymentReference: row.paymentReference,
    payoutError: row.payoutError,
    version: row.version,
  });

const STATEMENT = {
  id: true,
  agentId: true,
  period: true,
  totalAmount: true,
  currency: true,
  lineCount: true,
  status: true,
  createdAt: true,
  createdByAccountId: true,
  approvedAt: true,
  approvedByAccountId: true,
  paidAt: true,
  paidByAccountId: true,
  paymentReference: true,
  payoutError: true,
  version: true,
} as const;

export class PrismaCommissionRepository implements CommissionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async addDelivery(
    market: MarketContext,
    delivery: DriverDelivery,
    meta: { readonly referralId: Id<'Referral'>; readonly recordedAt: Temporal.Instant },
  ): Promise<boolean> {
    const created = await this.prisma.tx(market).agentsDelivery.createMany({
      data: [
        {
          ...scope(market),
          deliveryId: delivery.deliveryId,
          courierId: delivery.courierId,
          referralId: meta.referralId,
          earningAmount: delivery.earning.amount,
          currency: delivery.earning.currency,
          occurredAt: toDate(delivery.occurredAt),
          recordedAt: toDate(meta.recordedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async addLine(market: MarketContext, line: CommissionLine): Promise<void> {
    await this.prisma.tx(market).agentsCommissionLine.create({
      data: {
        ...scope(market),
        id: line.id,
        deliveryId: line.deliveryId,
        agentId: line.agentId,
        referralId: line.referralId,
        courierId: line.courierId,
        earningAmount: line.driverEarning.amount,
        rateBps: line.rateBps,
        commissionAmount: line.commission.amount,
        currency: line.commission.currency,
        occurredAt: toDate(line.occurredAt),
        recordedAt: toDate(line.recordedAt),
        statementId: line.statementId,
      },
    });
  }

  async lines(market: MarketContext, query: LineQuery): Promise<CommissionLine[]> {
    const rows = await this.prisma.tx(market).agentsCommissionLine.findMany({
      where: {
        ...scope(market),
        ...(query.agentId === undefined ? {} : { agentId: query.agentId }),
        ...(query.statementId === undefined ? {} : { statementId: query.statementId }),
        ...(query.unbilled === true ? { statementId: null } : {}),
        ...(query.from === undefined && query.before === undefined
          ? {}
          : {
              occurredAt: {
                ...(query.from === undefined ? {} : { gte: toDate(query.from) }),
                ...(query.before === undefined ? {} : { lt: toDate(query.before) }),
              },
            }),
        ...before(query.after),
      },
      orderBy: { id: 'desc' },
      take: query.limit,
      select: LINE,
    });
    return rows.map(readLine);
  }

  async openLinesBefore(
    market: MarketContext,
    beforeInstant: Temporal.Instant,
  ): Promise<Map<string, CommissionLine[]>> {
    const rows = await this.prisma.tx(market).agentsCommissionLine.findMany({
      where: { ...scope(market), statementId: null, occurredAt: { lt: toDate(beforeInstant) } },
      orderBy: [{ agentId: 'asc' }, { occurredAt: 'asc' }, { id: 'asc' }],
      select: LINE,
    });
    const byAgent = new Map<string, CommissionLine[]>();
    for (const row of rows) {
      const list = byAgent.get(row.agentId) ?? [];
      list.push(readLine(row));
      byAgent.set(row.agentId, list);
    }
    return byAgent;
  }

  async attach(
    market: MarketContext,
    lineIds: readonly string[],
    statementId: Id<'Statement'>,
  ): Promise<void> {
    const updated = await this.prisma.tx(market).agentsCommissionLine.updateMany({
      where: { ...scope(market), id: { in: [...lineIds] }, statementId: null },
      data: { statementId },
    });
    if (updated.count !== lineIds.length) throw new StaleAggregateError('statement', statementId);
  }

  async unbilledBetween(
    market: MarketContext,
    agentIds: readonly string[],
    from: Temporal.Instant,
    beforeInstant: Temporal.Instant,
  ): Promise<Map<string, bigint>> {
    if (agentIds.length === 0) return new Map();
    const groups = await this.prisma.tx(market).agentsCommissionLine.groupBy({
      by: ['agentId'],
      where: {
        ...scope(market),
        agentId: { in: [...agentIds] },
        statementId: null,
        occurredAt: { gte: toDate(from), lt: toDate(beforeInstant) },
      },
      _sum: { commissionAmount: true },
      orderBy: { agentId: 'asc' },
    });
    return new Map(groups.map((group) => [group.agentId, group._sum.commissionAmount ?? 0n]));
  }

  async addStatement(market: MarketContext, statement: Statement): Promise<void> {
    await this.prisma.tx(market).agentsStatement.create({
      data: {
        ...scope(market),
        id: statement.id,
        agentId: statement.agentId,
        period: statement.period,
        totalAmount: statement.total.amount,
        currency: statement.total.currency,
        lineCount: statement.lineCount,
        status: statement.status,
        createdAt: toDate(statement.createdAt),
        createdByAccountId: statement.createdByAccountId,
        approvedAt: maybeDate(statement.approvedAt),
        approvedByAccountId: statement.approvedByAccountId,
        paidAt: maybeDate(statement.paidAt),
        paidByAccountId: statement.paidByAccountId,
        paymentReference: statement.paymentReference,
        payoutError: statement.payoutError,
        version: statement.version,
      },
    });
  }

  async findStatement(market: MarketContext, id: Id<'Statement'>): Promise<Statement | null> {
    const row = await this.prisma.tx(market).agentsStatement.findFirst({
      where: { ...scope(market), id },
      select: STATEMENT,
    });
    return row === null ? null : readStatement(row);
  }

  async saveStatement(
    market: MarketContext,
    statement: Statement,
    readVersion: number,
  ): Promise<void> {
    const updated = await this.prisma.tx(market).agentsStatement.updateMany({
      where: { ...scope(market), id: statement.id, version: readVersion },
      data: {
        status: statement.status,
        approvedAt: maybeDate(statement.approvedAt),
        approvedByAccountId: statement.approvedByAccountId,
        paidAt: maybeDate(statement.paidAt),
        paidByAccountId: statement.paidByAccountId,
        paymentReference: statement.paymentReference,
        payoutError: statement.payoutError,
        version: statement.version,
      },
    });
    if (updated.count !== 1) throw new StaleAggregateError('statement', statement.id);
  }

  async statements(market: MarketContext, query: StatementQuery): Promise<Statement[]> {
    const rows = await this.prisma.tx(market).agentsStatement.findMany({
      where: {
        ...scope(market),
        ...(query.agentId === undefined ? {} : { agentId: query.agentId }),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.period === undefined ? {} : { period: query.period }),
        ...before(query.after),
      },
      orderBy: { id: 'desc' },
      take: query.limit,
      select: STATEMENT,
    });
    return rows.map(readStatement);
  }
}

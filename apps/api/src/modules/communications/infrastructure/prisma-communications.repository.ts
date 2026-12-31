import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CommunicationsRepository } from '../application/ports';
import type { Call, CallDirection, CallStatus } from '../domain/call';
import type {
  Author,
  Channel,
  Message,
  Relay,
  RelayReason,
  Report,
  Reporter,
  Via,
} from '../domain/chat';
import type { Session } from '../domain/session';

// The communications tables through the open unit's guarded client: every `where` and every row
// pins the unit's Market and tenant.

const MAX_MESSAGES = 500;
/** Messages (with their reports) one purge unit deletes. */
const PURGE_BATCH = 1000;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const maybeDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

const scope = (market: MarketContext) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
});

interface SessionRow {
  deliveryId: string;
  poolNumber: string | null;
  recipientHash: string;
  courierAccountId: string | null;
  closesAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const readSession = (row: SessionRow): Session => ({
  deliveryId: row.deliveryId,
  poolNumber: row.poolNumber,
  recipientHash: row.recipientHash,
  courierId: row.courierAccountId,
  closesAt: maybeInstant(row.closesAt),
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
});

interface MessageRow {
  id: string;
  deliveryId: string;
  courierAccountId: string | null;
  channel: string;
  author: string;
  via: string;
  body: string;
  quickReply: boolean;
  filtered: boolean;
  providerMessageId: string | null;
  createdAt: Date;
}

const readMessage = (row: MessageRow): Message => ({
  id: row.id as Id<'Message'>,
  deliveryId: row.deliveryId,
  courierId: row.courierAccountId,
  channel: row.channel as Channel,
  author: row.author as Author,
  via: row.via as Via,
  body: row.body,
  quickReply: row.quickReply,
  filtered: row.filtered,
  providerMessageId: row.providerMessageId,
  createdAt: toInstant(row.createdAt),
});

interface CallRow {
  id: string;
  deliveryId: string;
  courierAccountId: string | null;
  direction: string;
  status: string;
  requestedAt: Date;
  endedAt: Date | null;
  durationSeconds: number | null;
  poolNumber: string;
  codeHash: string | null;
  codeExpiresAt: Date | null;
  codeUsedAt: Date | null;
  providerCallId: string | null;
}

const readCall = (row: CallRow): Call => ({
  id: row.id as Id<'Call'>,
  deliveryId: row.deliveryId,
  courierId: row.courierAccountId,
  direction: row.direction as CallDirection,
  status: row.status as CallStatus,
  requestedAt: toInstant(row.requestedAt),
  endedAt: maybeInstant(row.endedAt),
  durationSeconds: row.durationSeconds,
  poolNumber: row.poolNumber,
  codeHash: row.codeHash,
  codeExpiresAt: maybeInstant(row.codeExpiresAt),
  codeUsedAt: maybeInstant(row.codeUsedAt),
  providerCallId: row.providerCallId,
});

interface ReportRow {
  id: string;
  deliveryId: string;
  messageId: string;
  reportedBy: string;
  reason: string;
  status: string;
  createdAt: Date;
  resolvedAt: Date | null;
  note: string | null;
}

const readReport = (row: ReportRow): Report => ({
  id: row.id as Id<'Report'>,
  deliveryId: row.deliveryId,
  messageId: row.messageId,
  reportedBy: row.reportedBy as Reporter,
  reason: row.reason,
  status: row.status as Report['status'],
  createdAt: toInstant(row.createdAt),
  resolvedAt: maybeInstant(row.resolvedAt),
  note: row.note,
});

interface RelayRow {
  id: string;
  deliveryId: string;
  reason: string;
  status: string;
  createdAt: Date;
  closedAt: Date | null;
  note: string | null;
}

const readRelay = (row: RelayRow): Relay => ({
  id: row.id as Id<'Relay'>,
  deliveryId: row.deliveryId,
  reason: row.reason as RelayReason,
  status: row.status as Relay['status'],
  createdAt: toInstant(row.createdAt),
  closedAt: maybeInstant(row.closedAt),
  note: row.note,
});

export class PrismaCommunicationsRepository implements CommunicationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findSession(market: MarketContext, deliveryId: string) {
    const row = await this.prisma
      .tx(market)
      .communicationsSession.findFirst({ where: { ...scope(market), deliveryId } });
    return row === null ? null : readSession(row);
  }

  async saveSession(market: MarketContext, session: Session) {
    const tx = this.prisma.tx(market);
    const data = {
      poolNumber: session.poolNumber,
      recipientHash: session.recipientHash,
      courierAccountId: session.courierId,
      closesAt: maybeDate(session.closesAt),
      updatedAt: toDate(session.updatedAt),
    };
    const updated = await tx.communicationsSession.updateMany({
      where: { ...scope(market), deliveryId: session.deliveryId },
      data,
    });
    if (updated.count > 0) return;
    await tx.communicationsSession.create({
      data: {
        ...scope(market),
        ...data,
        deliveryId: session.deliveryId,
        createdAt: toDate(session.createdAt),
      },
    });
  }

  async openSessionsOf(market: MarketContext, recipientHash: string, now: Temporal.Instant) {
    const rows = await this.prisma.tx(market).communicationsSession.findMany({
      where: {
        ...scope(market),
        recipientHash,
        OR: [{ closesAt: null }, { closesAt: { gt: toDate(now) } }],
      },
      orderBy: [{ updatedAt: 'desc' }, { deliveryId: 'asc' }],
      take: 100,
    });
    return rows.map(readSession);
  }

  async addMessage(market: MarketContext, message: Message) {
    const { courierId, createdAt, ...rest } = message;
    await this.prisma.tx(market).communicationsMessage.create({
      data: {
        ...scope(market),
        ...rest,
        courierAccountId: courierId,
        createdAt: toDate(createdAt),
      },
    });
  }

  async findMessage(market: MarketContext, id: string) {
    const row = await this.prisma
      .tx(market)
      .communicationsMessage.findFirst({ where: { ...scope(market), id } });
    return row === null ? null : readMessage(row);
  }

  async hasProviderMessage(market: MarketContext, providerMessageId: string) {
    const row = await this.prisma.tx(market).communicationsMessage.findFirst({
      where: { ...scope(market), providerMessageId },
      select: { id: true },
    });
    return row !== null;
  }

  async messagesOf(market: MarketContext, deliveryId: string) {
    const rows = await this.prisma.tx(market).communicationsMessage.findMany({
      where: { ...scope(market), deliveryId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_MESSAGES,
    });
    return rows.map(readMessage).reverse();
  }

  async addCall(market: MarketContext, call: Call) {
    await this.prisma.tx(market).communicationsCall.create({
      data: {
        ...scope(market),
        id: call.id,
        deliveryId: call.deliveryId,
        courierAccountId: call.courierId,
        direction: call.direction,
        status: call.status,
        requestedAt: toDate(call.requestedAt),
        endedAt: maybeDate(call.endedAt),
        durationSeconds: call.durationSeconds,
        poolNumber: call.poolNumber,
        codeHash: call.codeHash,
        codeExpiresAt: maybeDate(call.codeExpiresAt),
        codeUsedAt: maybeDate(call.codeUsedAt),
        providerCallId: call.providerCallId,
      },
    });
  }

  async findCall(market: MarketContext, id: string) {
    const row = await this.prisma
      .tx(market)
      .communicationsCall.findFirst({ where: { ...scope(market), id } });
    return row === null ? null : readCall(row);
  }

  async findByCode(market: MarketContext, codeHash: string, poolNumber: string) {
    const row = await this.prisma.tx(market).communicationsCall.findFirst({
      where: { ...scope(market), codeHash, poolNumber, codeUsedAt: null },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    });
    return row === null ? null : readCall(row);
  }

  async findByProviderCall(market: MarketContext, providerCallId: string) {
    const row = await this.prisma
      .tx(market)
      .communicationsCall.findFirst({ where: { ...scope(market), providerCallId } });
    return row === null ? null : readCall(row);
  }

  async countCodeFailures(market: MarketContext, poolNumber: string, since: Temporal.Instant) {
    return this.prisma.tx(market).communicationsCodeFailure.count({
      where: { ...scope(market), poolNumber, failedAt: { gt: toDate(since) } },
    });
  }

  async addCodeFailure(
    market: MarketContext,
    failure: { readonly id: string; readonly poolNumber: string; readonly at: Temporal.Instant },
  ) {
    await this.prisma.tx(market).communicationsCodeFailure.create({
      data: {
        ...scope(market),
        id: failure.id,
        poolNumber: failure.poolNumber,
        failedAt: toDate(failure.at),
      },
    });
  }

  async useCode(
    market: MarketContext,
    callId: string,
    at: Temporal.Instant,
    providerCallId: string | null,
  ) {
    const updated = await this.prisma.tx(market).communicationsCall.updateMany({
      where: { ...scope(market), id: callId, codeUsedAt: null },
      data: { codeUsedAt: toDate(at), providerCallId },
    });
    return updated.count === 1;
  }

  async setCallOutcome(
    market: MarketContext,
    callId: string,
    outcome: {
      readonly status: CallStatus;
      readonly endedAt: Temporal.Instant | null;
      readonly durationSeconds: number | null;
    },
  ) {
    await this.prisma.tx(market).communicationsCall.updateMany({
      where: { ...scope(market), id: callId },
      data: {
        status: outcome.status,
        endedAt: maybeDate(outcome.endedAt),
        durationSeconds: outcome.durationSeconds,
      },
    });
  }

  async callsOf(market: MarketContext, deliveryId: string) {
    const rows = await this.prisma.tx(market).communicationsCall.findMany({
      where: { ...scope(market), deliveryId },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: MAX_MESSAGES,
    });
    return rows.map(readCall);
  }

  async findReport(market: MarketContext, id: string) {
    const row = await this.prisma
      .tx(market)
      .communicationsReport.findFirst({ where: { ...scope(market), id } });
    return row === null ? null : readReport(row);
  }

  async reportOf(market: MarketContext, messageId: string, reportedBy: Reporter) {
    const row = await this.prisma
      .tx(market)
      .communicationsReport.findFirst({ where: { ...scope(market), messageId, reportedBy } });
    return row === null ? null : readReport(row);
  }

  async addReport(market: MarketContext, report: Report) {
    const { createdAt, resolvedAt, ...rest } = report;
    await this.prisma.tx(market).communicationsReport.create({
      data: {
        ...scope(market),
        ...rest,
        createdAt: toDate(createdAt),
        resolvedAt: maybeDate(resolvedAt),
      },
    });
  }

  async saveReport(market: MarketContext, report: Report) {
    await this.prisma.tx(market).communicationsReport.updateMany({
      where: { ...scope(market), id: report.id },
      data: {
        status: report.status,
        resolvedAt: maybeDate(report.resolvedAt),
        note: report.note,
      },
    });
  }

  async listReports(
    market: MarketContext,
    query: {
      readonly status: 'open' | 'resolved';
      readonly after?: string;
      readonly limit: number;
    },
  ) {
    const tx = this.prisma.tx(market);
    const rows = await tx.communicationsReport.findMany({
      where: {
        ...scope(market),
        status: query.status,
        ...(query.after === undefined ? {} : { id: { lt: query.after } }),
      },
      orderBy: { id: 'desc' },
      take: query.limit,
    });
    const messages = await tx.communicationsMessage.findMany({
      where: { ...scope(market), id: { in: rows.map((row) => row.messageId) } },
    });
    const byId = new Map(messages.map((row) => [row.id, readMessage(row)]));
    return rows.map((row) => ({
      report: readReport(row),
      message: byId.get(row.messageId) ?? null,
    }));
  }

  async findRelay(market: MarketContext, id: string) {
    const row = await this.prisma
      .tx(market)
      .communicationsRelay.findFirst({ where: { ...scope(market), id } });
    return row === null ? null : readRelay(row);
  }

  async openRelayOf(market: MarketContext, deliveryId: string, reason: RelayReason) {
    const row = await this.prisma.tx(market).communicationsRelay.findFirst({
      where: { ...scope(market), deliveryId, reason, status: 'open' },
    });
    return row === null ? null : readRelay(row);
  }

  async addRelay(market: MarketContext, relay: Relay) {
    const { createdAt, closedAt, ...rest } = relay;
    await this.prisma.tx(market).communicationsRelay.create({
      data: {
        ...scope(market),
        ...rest,
        createdAt: toDate(createdAt),
        closedAt: maybeDate(closedAt),
      },
    });
  }

  async saveRelay(market: MarketContext, relay: Relay) {
    await this.prisma.tx(market).communicationsRelay.updateMany({
      where: { ...scope(market), id: relay.id },
      data: { status: relay.status, closedAt: maybeDate(relay.closedAt), note: relay.note },
    });
  }

  async relaysOf(market: MarketContext, deliveryId: string) {
    const rows = await this.prisma.tx(market).communicationsRelay.findMany({
      where: { ...scope(market), deliveryId },
      orderBy: { id: 'asc' },
      take: 100,
    });
    return rows.map(readRelay);
  }

  async listRelays(
    market: MarketContext,
    query: { readonly status: 'open' | 'closed'; readonly after?: string; readonly limit: number },
  ) {
    const rows = await this.prisma.tx(market).communicationsRelay.findMany({
      where: {
        ...scope(market),
        status: query.status,
        ...(query.after === undefined ? {} : { id: { lt: query.after } }),
      },
      orderBy: { id: 'desc' },
      take: query.limit,
    });
    return rows.map(readRelay);
  }

  async purge(market: MarketContext, before: Temporal.Instant, now: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const cutOff = toDate(before);
    await tx.communicationsCall.updateMany({
      where: { ...scope(market), status: 'requested', codeExpiresAt: { lte: toDate(now) } },
      data: { status: 'expired' },
    });
    // A report goes with the message it reports: a bounded batch of messages at a time.
    const gone = await tx.communicationsMessage.findMany({
      where: { ...scope(market), createdAt: { lt: cutOff } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: PURGE_BATCH,
      select: { id: true },
    });
    const ids = gone.map((row) => row.id);
    const reports = await tx.communicationsReport.deleteMany({
      where: { ...scope(market), OR: [{ createdAt: { lt: cutOff } }, { messageId: { in: ids } }] },
    });
    const messages = await tx.communicationsMessage.deleteMany({
      where: { ...scope(market), id: { in: ids } },
    });
    const calls = await tx.communicationsCall.deleteMany({
      where: { ...scope(market), requestedAt: { lt: cutOff } },
    });
    await tx.communicationsRelay.deleteMany({
      where: { ...scope(market), createdAt: { lt: cutOff } },
    });
    // A session never closed (its end event lost) goes once nothing has touched it.
    await tx.communicationsSession.deleteMany({
      where: {
        ...scope(market),
        OR: [{ closesAt: { lt: cutOff } }, { closesAt: null, updatedAt: { lt: cutOff } }],
      },
    });
    // Wrong codes matter for a minute only.
    await tx.communicationsCodeFailure.deleteMany({
      where: { ...scope(market), failedAt: { lt: toDate(now.subtract({ hours: 24 })) } },
    });
    return {
      messages: messages.count,
      calls: calls.count,
      reports: reports.count,
      more: ids.length === PURGE_BATCH,
    };
  }
}

import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { ConversationRepository } from '../application/ports';
import type { Flag, FlagStatus, Message, Side, Thread } from '../domain/conversation';

// The conversation tables through the open unit's guarded client: every `where` and every row
// pins the unit's Market and tenant. A thread's counters move with atomic increments, so two
// messages posted at once both count; the read marker sets them back to zero.

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

const scope = (market: MarketContext) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
});

const THREAD = {
  id: true,
  agentId: true,
  courierId: true,
  subject: true,
  startedBy: true,
  startedByAccountId: true,
  createdAt: true,
  lastMessageAt: true,
  unreadByAdmin: true,
  unreadByAgent: true,
  openFlags: true,
} as const;

interface ThreadRow {
  id: string;
  agentId: string;
  courierId: string | null;
  subject: string;
  startedBy: string;
  startedByAccountId: string;
  createdAt: Date;
  lastMessageAt: Date;
  unreadByAdmin: number;
  unreadByAgent: number;
  openFlags: number;
}

const readThread = (row: ThreadRow): Thread =>
  Object.freeze({
    id: row.id as Id<'Thread'>,
    agentId: row.agentId as Id<'Agent'>,
    courierId: row.courierId,
    subject: row.subject,
    startedBy: row.startedBy as Side,
    startedByAccountId: row.startedByAccountId,
    createdAt: toInstant(row.createdAt),
    lastMessageAt: toInstant(row.lastMessageAt),
    unreadByAdmin: row.unreadByAdmin,
    unreadByAgent: row.unreadByAgent,
    openFlags: row.openFlags,
  });

const MESSAGE = {
  id: true,
  threadId: true,
  author: true,
  authorAccountId: true,
  body: true,
  createdAt: true,
} as const;

const readMessage = (row: {
  id: string;
  threadId: string;
  author: string;
  authorAccountId: string;
  body: string;
  createdAt: Date;
}): Message =>
  Object.freeze({
    id: row.id as Id<'Message'>,
    threadId: row.threadId as Id<'Thread'>,
    author: row.author as Side,
    authorAccountId: row.authorAccountId,
    body: row.body,
    createdAt: toInstant(row.createdAt),
  });

const FLAG = {
  id: true,
  threadId: true,
  agentId: true,
  title: true,
  status: true,
  raisedBy: true,
  raisedByAccountId: true,
  raisedAt: true,
  assigneeAccountId: true,
  resolvedAt: true,
  resolutionNote: true,
  updatedAt: true,
  version: true,
} as const;

const readFlag = (row: {
  id: string;
  threadId: string;
  agentId: string;
  title: string;
  status: string;
  raisedBy: string;
  raisedByAccountId: string;
  raisedAt: Date;
  assigneeAccountId: string | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
  updatedAt: Date;
  version: number;
}): Flag =>
  Object.freeze({
    id: row.id as Id<'Flag'>,
    threadId: row.threadId as Id<'Thread'>,
    agentId: row.agentId as Id<'Agent'>,
    title: row.title,
    status: row.status as FlagStatus,
    raisedBy: row.raisedBy as Side,
    raisedByAccountId: row.raisedByAccountId,
    raisedAt: toInstant(row.raisedAt),
    assigneeAccountId: row.assigneeAccountId,
    resolvedAt: maybeInstant(row.resolvedAt),
    resolutionNote: row.resolutionNote,
    updatedAt: toInstant(row.updatedAt),
    version: row.version,
  });

export class PrismaConversationRepository implements ConversationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async addThread(market: MarketContext, thread: Thread): Promise<void> {
    await this.prisma.tx(market).agentsThread.create({
      data: {
        ...scope(market),
        id: thread.id,
        agentId: thread.agentId,
        courierId: thread.courierId,
        subject: thread.subject,
        startedBy: thread.startedBy,
        startedByAccountId: thread.startedByAccountId,
        createdAt: toDate(thread.createdAt),
        lastMessageAt: toDate(thread.lastMessageAt),
        unreadByAdmin: thread.unreadByAdmin,
        unreadByAgent: thread.unreadByAgent,
        openFlags: thread.openFlags,
      },
    });
  }

  async findThread(market: MarketContext, id: Id<'Thread'>): Promise<Thread | null> {
    const row = await this.prisma.tx(market).agentsThread.findFirst({
      where: { ...scope(market), id },
      select: THREAD,
    });
    return row === null ? null : readThread(row);
  }

  async listThreads(
    market: MarketContext,
    query: {
      readonly agentId?: string;
      readonly withOpenFlags?: boolean;
      readonly after?: string;
      readonly limit: number;
    },
  ): Promise<Thread[]> {
    const tx = this.prisma.tx(market);
    const filter = {
      ...scope(market),
      ...(query.agentId === undefined ? {} : { agentId: query.agentId }),
      ...(query.withOpenFlags === true ? { openFlags: { gt: 0 } } : {}),
    };
    let page = {};
    if (query.after !== undefined) {
      const cursor = await tx.agentsThread.findFirst({
        where: {
          ...scope(market),
          id: query.after,
          ...(query.agentId === undefined ? {} : { agentId: query.agentId }),
        },
        select: { id: true, lastMessageAt: true },
      });
      if (cursor === null) return [];
      page = {
        OR: [
          { lastMessageAt: { lt: cursor.lastMessageAt } },
          { lastMessageAt: cursor.lastMessageAt, id: { lt: cursor.id } },
        ],
      };
    }
    const rows = await tx.agentsThread.findMany({
      where: { ...filter, ...page },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      select: THREAD,
    });
    return rows.map(readThread);
  }

  async addMessage(market: MarketContext, message: Message): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.agentsMessage.create({
      data: {
        ...scope(market),
        id: message.id,
        threadId: message.threadId,
        author: message.author,
        authorAccountId: message.authorAccountId,
        body: message.body,
        createdAt: toDate(message.createdAt),
      },
    });
    const at = toDate(message.createdAt);
    const updated = await tx.agentsThread.updateMany({
      where: { ...scope(market), id: message.threadId },
      data:
        message.author === 'admin'
          ? {
              lastMessageAt: at,
              unreadByAgent: { increment: 1 },
              unreadByAdmin: 0,
              adminReadAt: at,
            }
          : {
              lastMessageAt: at,
              unreadByAdmin: { increment: 1 },
              unreadByAgent: 0,
              agentReadAt: at,
            },
    });
    if (updated.count !== 1) throw new StaleAggregateError('thread', message.threadId);
  }

  async messages(
    market: MarketContext,
    threadId: Id<'Thread'>,
    query: { readonly after?: string; readonly limit: number },
  ): Promise<Message[]> {
    const rows = await this.prisma.tx(market).agentsMessage.findMany({
      where: {
        ...scope(market),
        threadId,
        ...(query.after === undefined ? {} : { id: { gt: query.after } }),
      },
      orderBy: { id: 'asc' },
      take: query.limit,
      select: MESSAGE,
    });
    return rows.map(readMessage);
  }

  async markRead(
    market: MarketContext,
    threadId: Id<'Thread'>,
    side: Side,
    now: Temporal.Instant,
    upTo: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).agentsThread.updateMany({
      // A message posted after the newest one read keeps the thread unread.
      where: { ...scope(market), id: threadId, lastMessageAt: { lte: toDate(upTo) } },
      data:
        side === 'admin'
          ? { unreadByAdmin: 0, adminReadAt: toDate(now) }
          : { unreadByAgent: 0, agentReadAt: toDate(now) },
    });
  }

  async addFlag(market: MarketContext, flag: Flag): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.agentsFlag.create({
      data: {
        ...scope(market),
        id: flag.id,
        threadId: flag.threadId,
        agentId: flag.agentId,
        title: flag.title,
        status: flag.status,
        raisedBy: flag.raisedBy,
        raisedByAccountId: flag.raisedByAccountId,
        raisedAt: toDate(flag.raisedAt),
        assigneeAccountId: flag.assigneeAccountId,
        resolvedAt: null,
        resolutionNote: null,
        updatedAt: toDate(flag.updatedAt),
        version: flag.version,
      },
    });
    await tx.agentsThread.updateMany({
      where: { ...scope(market), id: flag.threadId },
      data: { openFlags: { increment: 1 } },
    });
  }

  async findFlag(market: MarketContext, id: Id<'Flag'>): Promise<Flag | null> {
    const row = await this.prisma.tx(market).agentsFlag.findFirst({
      where: { ...scope(market), id },
      select: FLAG,
    });
    return row === null ? null : readFlag(row);
  }

  async saveFlag(market: MarketContext, flag: Flag, before: Flag): Promise<void> {
    const tx = this.prisma.tx(market);
    const updated = await tx.agentsFlag.updateMany({
      where: { ...scope(market), id: flag.id, version: before.version },
      data: {
        status: flag.status,
        assigneeAccountId: flag.assigneeAccountId,
        resolvedAt: flag.resolvedAt === null ? null : toDate(flag.resolvedAt),
        resolutionNote: flag.resolutionNote,
        updatedAt: toDate(flag.updatedAt),
        version: flag.version,
      },
    });
    if (updated.count !== 1) throw new StaleAggregateError('flag', flag.id);
    if (before.status !== 'resolved' && flag.status === 'resolved') {
      await tx.agentsThread.updateMany({
        where: { ...scope(market), id: flag.threadId, openFlags: { gt: 0 } },
        data: { openFlags: { decrement: 1 } },
      });
    }
  }

  async flagsOf(market: MarketContext, threadId: Id<'Thread'>): Promise<Flag[]> {
    const rows = await this.prisma.tx(market).agentsFlag.findMany({
      where: { ...scope(market), threadId },
      orderBy: { id: 'desc' },
      take: 200,
      select: FLAG,
    });
    return rows.map(readFlag);
  }

  async listFlags(
    market: MarketContext,
    query: {
      readonly statuses?: readonly FlagStatus[];
      readonly assigneeAccountId?: string;
      readonly agentId?: string;
      readonly after?: string;
      readonly limit: number;
    },
  ): Promise<Flag[]> {
    const rows = await this.prisma.tx(market).agentsFlag.findMany({
      where: {
        ...scope(market),
        ...(query.statuses === undefined ? {} : { status: { in: [...query.statuses] } }),
        ...(query.assigneeAccountId === undefined
          ? {}
          : { assigneeAccountId: query.assigneeAccountId }),
        ...(query.agentId === undefined ? {} : { agentId: query.agentId }),
        ...(query.after === undefined ? {} : { id: { lt: query.after } }),
      },
      orderBy: { id: 'desc' },
      take: query.limit,
      select: FLAG,
    });
    return rows.map(readFlag);
  }
}

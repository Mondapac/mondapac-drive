import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import { SettingsPendingClash, type SettingChangeRepository } from '../application/ports';
import type { ChangeStatus, SettingChange, SettingSection, SettingValues } from '../domain/change';

// The settings history through the open unit's guarded client: every `where` and every row pins
// the unit's Market and tenant. Ids are UUIDv7, so newest first is id order.

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const scope = (market: MarketContext) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
});

const CHANGE = {
  id: true,
  section: true,
  values: true,
  effectiveFrom: true,
  status: true,
  note: true,
  proposedBy: true,
  proposedAt: true,
  decidedBy: true,
  decidedAt: true,
  decisionNote: true,
  version: true,
} as const;

interface ChangeRow {
  id: string;
  section: string;
  values: unknown;
  effectiveFrom: Date;
  status: string;
  note: string | null;
  proposedBy: string;
  proposedAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  version: number;
}

const valuesOf = (json: unknown): SettingValues | null =>
  typeof json === 'object' && json !== null && !Array.isArray(json)
    ? Object.freeze({ ...(json as Record<string, unknown>) })
    : null;

const readChange = (row: ChangeRow): SettingChange =>
  Object.freeze({
    id: row.id as Id<'SettingChange'>,
    section: row.section as SettingSection,
    values: valuesOf(row.values),
    effectiveFrom: toInstant(row.effectiveFrom),
    status: row.status as ChangeStatus,
    note: row.note,
    proposedBy: row.proposedBy,
    proposedAt: toInstant(row.proposedAt),
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt === null ? null : toInstant(row.decidedAt),
    decisionNote: row.decisionNote,
    version: row.version,
  });

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

export class PrismaSettingChangeRepository implements SettingChangeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, change: SettingChange): Promise<void> {
    try {
      await this.prisma.tx(market).settingsChange.create({
        data: {
          ...scope(market),
          id: change.id,
          section: change.section,
          ...(change.values === null
            ? {}
            : { values: { ...change.values } as Prisma.InputJsonObject }),
          effectiveFrom: toDate(change.effectiveFrom),
          status: change.status,
          note: change.note,
          proposedBy: change.proposedBy,
          proposedAt: toDate(change.proposedAt),
          decidedBy: change.decidedBy,
          decidedAt: change.decidedAt === null ? null : toDate(change.decidedAt),
          decisionNote: change.decisionNote,
          version: change.version,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new SettingsPendingClash();
      throw error;
    }
  }

  async findById(market: MarketContext, id: Id<'SettingChange'>): Promise<SettingChange | null> {
    const row = await this.prisma.tx(market).settingsChange.findFirst({
      where: { ...scope(market), id },
      select: CHANGE,
    });
    return row === null ? null : readChange(row);
  }

  async save(market: MarketContext, change: SettingChange, readVersion: number): Promise<void> {
    const updated = await this.prisma.tx(market).settingsChange.updateMany({
      where: { ...scope(market), id: change.id, version: readVersion },
      data: {
        status: change.status,
        effectiveFrom: toDate(change.effectiveFrom),
        decidedBy: change.decidedBy,
        decidedAt: change.decidedAt === null ? null : toDate(change.decidedAt),
        decisionNote: change.decisionNote,
        version: change.version,
      },
    });
    if (updated.count !== 1) throw new StaleAggregateError('setting-change', change.id);
  }

  async list(
    market: MarketContext,
    query: {
      readonly section?: SettingSection;
      readonly status?: ChangeStatus;
      readonly limit: number;
    },
  ): Promise<SettingChange[]> {
    const rows = await this.prisma.tx(market).settingsChange.findMany({
      where: {
        ...scope(market),
        ...(query.section === undefined ? {} : { section: query.section }),
        ...(query.status === undefined ? {} : { status: query.status }),
      },
      orderBy: { id: 'desc' },
      take: query.limit,
      select: CHANGE,
    });
    return rows.map(readChange);
  }

  async approved(market: MarketContext, section?: SettingSection): Promise<SettingChange[]> {
    const rows = await this.prisma.tx(market).settingsChange.findMany({
      where: {
        ...scope(market),
        status: 'approved',
        ...(section === undefined ? {} : { section }),
      },
      orderBy: [{ effectiveFrom: 'asc' }, { id: 'asc' }],
      select: CHANGE,
    });
    return rows.map(readChange);
  }
}

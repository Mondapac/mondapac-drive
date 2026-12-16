import { Temporal } from '@mondapac-drive/shared-kernel';
import type { MarketContext } from '@mondapac-drive/shared-kernel';
import {
  counterKeyText,
  type AiUsageStore,
  type BudgetCounterKey,
  type BudgetLine,
  type CallRecord,
  type CounterAmounts,
  type ReservationRecord,
} from '../../ai/usage/ai-usage-store';
import type { PrismaService } from '../prisma.service';

/** A calendar day as the DATE column takes it. */
const dateOf = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00Z`);
const plainDateOf = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));
const instantOf = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const timestampOf = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);

/**
 * {@link AiUsageStore} on the three `platform.ai_*` tables (migration
 * 20261217030000_platform_ai_usage; lite copy of the marketplace's store). Every statement goes
 * through `tx(market)`, so the market guard pins it to the unit's Market and tenant. The cap
 * check is a conditional `updateMany` (one `UPDATE ... WHERE held <= cap - amount`), which
 * PostgreSQL re-checks on the latest row version after waiting for a concurrent writer, so two
 * units can never both pass a cap that has room for one.
 */
export class PrismaAiUsageStore implements AiUsageStore {
  constructor(private readonly prisma: PrismaService) {}

  async hold(
    market: MarketContext,
    lines: readonly BudgetLine[],
    amountMicroUsd: number,
  ): Promise<boolean> {
    if (lines.some((line) => line.capMicroUsd < amountMicroUsd)) return false;
    const tx = this.prisma.tx(market);
    await tx.aiBudgetCounter.createMany({
      data: lines.map((line) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        period: line.period,
        periodStart: dateOf(line.periodStart),
        scope: line.scope,
        scopeKey: line.scopeKey,
      })),
      skipDuplicates: true,
    });
    for (const line of lines) {
      const held = await tx.aiBudgetCounter.updateMany({
        where: {
          ...this.#whereOf(market, line),
          heldMicroUsd: { lte: BigInt(line.capMicroUsd - amountMicroUsd) },
        },
        data: { heldMicroUsd: { increment: BigInt(amountMicroUsd) } },
      });
      if (held.count !== 1) return false;
    }
    return true;
  }

  async adjust(
    market: MarketContext,
    keys: readonly BudgetCounterKey[],
    heldDelta: number,
    spent: number,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    for (const key of keys) {
      // A counter purged meanwhile is not recreated: there is nothing left to correct.
      await tx.aiBudgetCounter.updateMany({
        where: this.#whereOf(market, key),
        data: {
          heldMicroUsd: { increment: BigInt(heldDelta) },
          spentMicroUsd: { increment: BigInt(spent) },
        },
      });
    }
  }

  async countersOf(
    market: MarketContext,
    keys: readonly BudgetCounterKey[],
  ): Promise<ReadonlyMap<string, CounterAmounts>> {
    if (keys.length === 0) return new Map();
    const rows = await this.prisma.tx(market).aiBudgetCounter.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        OR: keys.map((key) => ({
          period: key.period,
          periodStart: dateOf(key.periodStart),
          scope: key.scope,
          scopeKey: key.scopeKey,
        })),
      },
      select: {
        period: true,
        periodStart: true,
        scope: true,
        scopeKey: true,
        heldMicroUsd: true,
        spentMicroUsd: true,
      },
    });
    return new Map(
      rows.map((row) => [
        counterKeyText({
          period: row.period as BudgetCounterKey['period'],
          periodStart: plainDateOf(row.periodStart),
          scope: row.scope as BudgetCounterKey['scope'],
          scopeKey: row.scopeKey,
        }),
        { heldMicroUsd: Number(row.heldMicroUsd), spentMicroUsd: Number(row.spentMicroUsd) },
      ]),
    );
  }

  async addReservation(market: MarketContext, reservation: ReservationRecord): Promise<void> {
    await this.prisma.tx(market).aiBudgetReservation.create({
      data: {
        id: reservation.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        day: dateOf(reservation.day),
        capability: reservation.capability,
        estimateMicroUsd: BigInt(reservation.estimateMicroUsd),
        createdAt: timestampOf(reservation.createdAt),
        expiresAt: timestampOf(reservation.expiresAt),
      },
    });
  }

  async takeReservation(market: MarketContext, id: string): Promise<ReservationRecord | null> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const row = await tx.aiBudgetReservation.findFirst({ where: { ...scope, id } });
    if (row === null) return null;
    // Of two concurrent takes, the second waits for the first and then deletes nothing.
    const deleted = await tx.aiBudgetReservation.deleteMany({ where: { ...scope, id } });
    if (deleted.count !== 1) return null;
    return {
      id: row.id,
      day: plainDateOf(row.day),
      capability: row.capability,
      estimateMicroUsd: Number(row.estimateMicroUsd),
      createdAt: instantOf(row.createdAt),
      expiresAt: instantOf(row.expiresAt),
    };
  }

  async expiredReservations(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly string[]> {
    const rows = await this.prisma.tx(market).aiBudgetReservation.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        expiresAt: { lt: timestampOf(before) },
      },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async addCall(market: MarketContext, call: CallRecord): Promise<boolean> {
    const inserted = await this.prisma.tx(market).aiCall.createMany({
      data: [
        {
          id: call.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          occurredAt: timestampOf(call.occurredAt),
          day: dateOf(call.day),
          capability: call.capability,
          provider: call.provider,
          model: call.model,
          attempt: call.attempt,
          inputTokens: call.inputTokens,
          outputTokens: call.outputTokens,
          costMicroUsd: BigInt(call.costMicroUsd),
          latencyMs: call.latencyMs,
          outcome: call.outcome,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async purgeCalls(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const rows = await tx.aiCall.findMany({
      where: { ...scope, occurredAt: { lt: timestampOf(before) } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    if (rows.length === 0) return 0;
    const deleted = await tx.aiCall.deleteMany({
      where: { ...scope, id: { in: rows.map((row) => row.id) } },
    });
    return deleted.count;
  }

  async purgeCounters(
    market: MarketContext,
    before: Temporal.PlainDate,
    limit: number,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const rows = await tx.aiBudgetCounter.findMany({
      where: { ...scope, periodStart: { lt: dateOf(before) } },
      orderBy: [{ periodStart: 'asc' }],
      take: limit,
      select: { period: true, periodStart: true, scope: true, scopeKey: true },
    });
    let count = 0;
    for (const row of rows) {
      const deleted = await tx.aiBudgetCounter.deleteMany({ where: { ...scope, ...row } });
      count += deleted.count;
    }
    return count;
  }

  #whereOf(market: MarketContext, key: BudgetCounterKey) {
    return {
      marketId: market.marketId,
      tenantId: market.tenantId,
      period: key.period,
      periodStart: dateOf(key.periodStart),
      scope: key.scope,
      scopeKey: key.scopeKey,
    };
  }
}

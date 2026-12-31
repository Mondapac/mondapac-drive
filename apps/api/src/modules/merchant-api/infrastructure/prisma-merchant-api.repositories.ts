import { Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { IdGenerator } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { IdempotencyStore, KeyProfileRepository } from '../application/ports';
import type { IdempotencyRecord, StoredAnswer } from '../domain/idempotency';
import type { KeyProfile } from '../domain/key-profile';
import { isApiScope } from '../domain/scopes';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface ProfileRow {
  readonly keyId: string;
  readonly merchantId: string;
  readonly scopes: string[];
  readonly requestsPerMinute: number | null;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

function profileOf(row: ProfileRow): KeyProfile {
  return {
    keyId: row.keyId,
    merchantId: row.merchantId,
    scopes: row.scopes.filter(isApiScope),
    requestsPerMinute: row.requestsPerMinute,
    updatedBy: row.updatedBy,
    updatedAt: toInstant(row.updatedAt),
  };
}

/** {@link KeyProfileRepository} on `merchant_api.key_profiles`, through the open unit's client. */
export class PrismaKeyProfileRepository implements KeyProfileRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ids: IdGenerator,
  ) {}

  async find(market: MarketContext, keyId: string): Promise<KeyProfile | undefined> {
    const row = await this.prisma.tx(market).merchantApiKeyProfile.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, keyId },
    });
    return row === null ? undefined : profileOf(row);
  }

  async listFor(market: MarketContext, merchantId: string): Promise<KeyProfile[]> {
    const rows = await this.prisma.tx(market).merchantApiKeyProfile.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, merchantId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map(profileOf);
  }

  async save(market: MarketContext, profile: KeyProfile): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const values = {
      scopes: [...profile.scopes],
      requestsPerMinute: profile.requestsPerMinute,
      updatedBy: profile.updatedBy,
      updatedAt: toDate(profile.updatedAt),
    };
    const changed = await tx.merchantApiKeyProfile.updateMany({
      where: { ...scope, keyId: profile.keyId, merchantId: profile.merchantId },
      data: values,
    });
    if (changed.count > 0) return true;
    const created = await tx.merchantApiKeyProfile.createMany({
      data: [
        {
          id: this.ids.next<'MerchantApiKeyProfile'>(),
          ...scope,
          keyId: profile.keyId,
          merchantId: profile.merchantId,
          ...values,
        },
      ],
      skipDuplicates: true,
    });
    // 0: the key has a profile of another merchant (fail closed, never moved silently).
    return created.count > 0;
  }
}

interface IdempotencyRow {
  readonly merchantId: string;
  readonly key: string;
  readonly fingerprint: string;
  readonly answerStatus: number | null;
  readonly answerBody: Prisma.JsonValue;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

function recordOf(row: IdempotencyRow): IdempotencyRecord {
  return {
    merchantId: row.merchantId,
    key: row.key,
    fingerprint: row.fingerprint,
    ...(row.answerStatus === null
      ? {}
      : { answer: { status: row.answerStatus, body: row.answerBody } }),
    createdAt: toInstant(row.createdAt),
    expiresAt: toInstant(row.expiresAt),
  };
}

/** {@link IdempotencyStore} on `merchant_api.idempotency_keys`, through the open unit's client. */
export class PrismaIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ids: IdGenerator,
  ) {}

  private where(market: MarketContext, merchantId: string, key: string) {
    return { marketId: market.marketId, tenantId: market.tenantId, merchantId, key };
  }

  async find(
    market: MarketContext,
    merchantId: string,
    key: string,
  ): Promise<IdempotencyRecord | undefined> {
    const row = await this.prisma.tx(market).merchantApiIdempotencyKey.findFirst({
      where: this.where(market, merchantId, key),
    });
    return row === null ? undefined : recordOf(row);
  }

  async dropExpired(
    market: MarketContext,
    merchantId: string,
    key: string,
    now: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).merchantApiIdempotencyKey.deleteMany({
      where: { ...this.where(market, merchantId, key), expiresAt: { lte: toDate(now) } },
    });
  }

  async purgeExpired(market: MarketContext, now: Temporal.Instant, limit: number): Promise<number> {
    const db = this.prisma.tx(market);
    const due = await db.merchantApiIdempotencyKey.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        expiresAt: { lte: toDate(now) },
      },
      select: { id: true },
      take: limit,
    });
    if (due.length === 0) return 0;
    const dropped = await db.merchantApiIdempotencyKey.deleteMany({
      where: { id: { in: due.map((row) => row.id) }, expiresAt: { lte: toDate(now) } },
    });
    return dropped.count;
  }

  async begin(market: MarketContext, record: IdempotencyRecord): Promise<boolean> {
    const created = await this.prisma.tx(market).merchantApiIdempotencyKey.createMany({
      data: [
        {
          id: this.ids.next<'MerchantApiIdempotencyKey'>(),
          marketId: market.marketId,
          tenantId: market.tenantId,
          merchantId: record.merchantId,
          key: record.key,
          fingerprint: record.fingerprint,
          createdAt: toDate(record.createdAt),
          expiresAt: toDate(record.expiresAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async complete(
    market: MarketContext,
    merchantId: string,
    key: string,
    answer: StoredAnswer,
    expiresAt: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).merchantApiIdempotencyKey.updateMany({
      where: { ...this.where(market, merchantId, key), answerStatus: null },
      data: {
        answerStatus: answer.status,
        answerBody: (answer.body ?? null) as Prisma.InputJsonValue,
        expiresAt: toDate(expiresAt),
      },
    });
  }

  async release(market: MarketContext, merchantId: string, key: string): Promise<void> {
    await this.prisma.tx(market).merchantApiIdempotencyKey.deleteMany({
      where: { ...this.where(market, merchantId, key), answerStatus: null },
    });
  }
}

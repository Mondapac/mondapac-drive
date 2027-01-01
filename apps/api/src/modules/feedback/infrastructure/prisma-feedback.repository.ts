import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  SUMMARY_CAP,
  type FeedbackRepository,
  type Page,
  type PurgeCounts,
  type RatingFilter,
  type StatusFilter,
} from '../application/ports';
import type {
  DropPreference,
  Preference,
  Problem,
  Rating,
  RatingFact,
  RatingTarget,
  RequestKind,
  RequestStatus,
  ReviewStatus,
  Tip,
  TipStatus,
  WindowRequest,
} from '../domain/feedback';
import type { RecipientProblemType } from '../domain/settings';

// Feedback's tables (handoff 95) through Prisma, no raw SQL. Every query names the Market and
// tenant; the platform's market guard checks it too.

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

/** The most rows one list or one delivery's read answers. */
const MAX_PER_DELIVERY = 50;

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

type RatingRow = Prisma.FeedbackRatingGetPayload<object>;
type ProblemRow = Prisma.FeedbackProblemGetPayload<object>;
type RequestRow = Prisma.FeedbackRequestGetPayload<object>;
type TipRow = Prisma.FeedbackTipGetPayload<object>;

const ratingOf = (row: RatingRow): Rating => ({
  id: row.id as Id<'Rating'>,
  deliveryId: row.deliveryId,
  target: row.target as RatingTarget,
  score: row.score,
  tags: row.tags,
  comment: row.comment,
  courierId: row.courierId,
  merchantId: row.merchantId,
  sellerKey: row.sellerKey,
  sellerName: row.sellerName,
  ratedBy: row.ratedBy,
  createdAt: toInstant(row.createdAt),
  reviewStatus: row.reviewStatus as ReviewStatus,
  reviewNote: row.reviewNote,
  reviewedBy: row.reviewedBy,
  reviewedAt: maybeInstant(row.reviewedAt),
  version: row.version,
});

const problemOf = (row: ProblemRow): Problem => ({
  id: row.id as Id<'Problem'>,
  deliveryId: row.deliveryId,
  merchantId: row.merchantId,
  courierId: row.courierId,
  type: row.type as RecipientProblemType,
  comment: row.comment,
  status: row.status as Problem['status'],
  createdAt: toInstant(row.createdAt),
  closedBy: row.closedBy,
  closedAt: maybeInstant(row.closedAt),
  closeNote: row.closeNote,
  version: row.version,
});

const requestOf = (row: RequestRow): WindowRequest => ({
  id: row.id as Id<'FeedbackRequest'>,
  deliveryId: row.deliveryId,
  merchantId: row.merchantId,
  kind: row.kind as RequestKind,
  windowStart: toInstant(row.windowStart),
  windowEnd: toInstant(row.windowEnd),
  status: row.status as RequestStatus,
  createdAt: toInstant(row.createdAt),
  closedBy: row.closedBy,
  closedAt: maybeInstant(row.closedAt),
  version: row.version,
});

const tipOf = (row: TipRow): Tip => ({
  id: row.id as Id<'Tip'>,
  deliveryId: row.deliveryId,
  courierId: row.courierId,
  amount: Number(row.amount),
  currency: row.currency,
  status: row.status as TipStatus,
  provider: row.provider,
  providerRef: row.providerRef,
  createdAt: toInstant(row.createdAt),
  paidAt: maybeInstant(row.paidAt),
  version: row.version,
});

/** {@link FeedbackRepository} on the `feedback` schema, through the open unit's guarded client. */
export class PrismaFeedbackRepository implements FeedbackRepository {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  // -- preferences ------------------------------------------------------------------------------

  async preference(market: MarketContext, deliveryId: string) {
    const row = await this.prisma.tx(market).feedbackPreference.findFirst({
      where: { ...this.scope(market), deliveryId },
    });
    if (row === null) return undefined;
    return {
      deliveryId: row.deliveryId,
      dropPreference: row.dropPreference as DropPreference | null,
      instructions: row.instructions,
      safePlace: row.safePlace,
      changes: row.changes,
      updatedAt: toInstant(row.updatedAt),
      version: row.version,
    };
  }

  async savePreference(
    market: MarketContext,
    preference: Preference,
    expectedVersion: number | undefined,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const data = {
      dropPreference: preference.dropPreference,
      instructions: preference.instructions,
      safePlace: preference.safePlace,
      changes: preference.changes,
      updatedAt: toDate(preference.updatedAt),
      version: preference.version,
    };
    if (expectedVersion === undefined) {
      const created = await tx.feedbackPreference.createMany({
        data: [{ ...this.scope(market), deliveryId: preference.deliveryId, ...data }],
        skipDuplicates: true,
      });
      return created.count === 1;
    }
    const updated = await tx.feedbackPreference.updateMany({
      where: { ...this.scope(market), deliveryId: preference.deliveryId, version: expectedVersion },
      data,
    });
    return updated.count === 1;
  }

  // -- ratings ----------------------------------------------------------------------------------

  async insertRating(market: MarketContext, rating: Rating): Promise<boolean> {
    const created = await this.prisma.tx(market).feedbackRating.createMany({
      data: [
        {
          ...this.scope(market),
          id: rating.id,
          deliveryId: rating.deliveryId,
          target: rating.target,
          score: rating.score,
          tags: [...rating.tags],
          comment: rating.comment,
          courierId: rating.courierId,
          merchantId: rating.merchantId,
          sellerKey: rating.sellerKey?.slice(0, 200) ?? null,
          sellerName: rating.sellerName?.slice(0, 200) ?? null,
          ratedBy: rating.ratedBy,
          createdAt: toDate(rating.createdAt),
          reviewStatus: rating.reviewStatus,
          reviewNote: rating.reviewNote,
          reviewedBy: rating.reviewedBy,
          reviewedAt: maybeDate(rating.reviewedAt),
          version: rating.version,
        },
      ],
      // One rating per delivery and target: a second answers false.
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async rating(market: MarketContext, id: Id<'Rating'>) {
    const row = await this.prisma.tx(market).feedbackRating.findFirst({
      where: { ...this.scope(market), id },
    });
    return row === null ? undefined : ratingOf(row);
  }

  async ratingsOf(market: MarketContext, deliveryId: string) {
    const rows = await this.prisma.tx(market).feedbackRating.findMany({
      where: { ...this.scope(market), deliveryId },
      orderBy: { createdAt: 'asc' },
      take: MAX_PER_DELIVERY,
    });
    return rows.map(ratingOf);
  }

  async updateRating(market: MarketContext, rating: Rating, expectedVersion: number) {
    const updated = await this.prisma.tx(market).feedbackRating.updateMany({
      where: { ...this.scope(market), id: rating.id, version: expectedVersion },
      data: {
        reviewStatus: rating.reviewStatus,
        reviewNote: rating.reviewNote,
        reviewedBy: rating.reviewedBy,
        reviewedAt: maybeDate(rating.reviewedAt),
        version: rating.version,
      },
    });
    return updated.count === 1;
  }

  async listRatings(market: MarketContext, filter: RatingFilter): Promise<Page<Rating>> {
    const tx = this.prisma.tx(market);
    const where: Prisma.FeedbackRatingWhereInput = {
      ...this.scope(market),
      ...(filter.reviewStatus === undefined ? {} : { reviewStatus: filter.reviewStatus }),
      ...(filter.target === undefined ? {} : { target: filter.target }),
      ...(filter.courierId === undefined ? {} : { courierId: filter.courierId }),
      ...(filter.maxScore === undefined ? {} : { score: { lte: filter.maxScore } }),
      ...(filter.since === undefined ? {} : { createdAt: { gte: toDate(filter.since) } }),
    };
    const [rows, total] = await Promise.all([
      tx.feedbackRating.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: filter.skip,
        take: filter.take,
      }),
      tx.feedbackRating.count({ where }),
    ]);
    return { items: rows.map(ratingOf), total };
  }

  async ratingFactsSince(market: MarketContext, since: Temporal.Instant): Promise<RatingFact[]> {
    const rows = await this.prisma.tx(market).feedbackRating.findMany({
      where: { ...this.scope(market), createdAt: { gte: toDate(since) } },
      select: {
        target: true,
        score: true,
        tags: true,
        courierId: true,
        sellerKey: true,
        sellerName: true,
      },
      orderBy: { createdAt: 'desc' },
      take: SUMMARY_CAP,
    });
    return rows.map((row) => ({ ...row, target: row.target as RatingTarget }));
  }

  // -- problems ---------------------------------------------------------------------------------

  async insertProblem(market: MarketContext, problem: Problem): Promise<void> {
    await this.prisma.tx(market).feedbackProblem.create({
      data: {
        ...this.scope(market),
        id: problem.id,
        deliveryId: problem.deliveryId,
        merchantId: problem.merchantId,
        courierId: problem.courierId,
        type: problem.type,
        comment: problem.comment,
        status: problem.status,
        createdAt: toDate(problem.createdAt),
        closedBy: problem.closedBy,
        closedAt: maybeDate(problem.closedAt),
        closeNote: problem.closeNote,
        version: problem.version,
      },
    });
  }

  async problem(market: MarketContext, id: Id<'Problem'>) {
    const row = await this.prisma.tx(market).feedbackProblem.findFirst({
      where: { ...this.scope(market), id },
    });
    return row === null ? undefined : problemOf(row);
  }

  async problemsOf(market: MarketContext, deliveryId: string) {
    const rows = await this.prisma.tx(market).feedbackProblem.findMany({
      where: { ...this.scope(market), deliveryId },
      orderBy: { createdAt: 'asc' },
      take: MAX_PER_DELIVERY,
    });
    return rows.map(problemOf);
  }

  async updateProblem(market: MarketContext, problem: Problem, expectedVersion: number) {
    const updated = await this.prisma.tx(market).feedbackProblem.updateMany({
      where: { ...this.scope(market), id: problem.id, version: expectedVersion },
      data: {
        status: problem.status,
        closedBy: problem.closedBy,
        closedAt: maybeDate(problem.closedAt),
        closeNote: problem.closeNote,
        version: problem.version,
      },
    });
    return updated.count === 1;
  }

  async listProblems(market: MarketContext, filter: StatusFilter<'open' | 'closed'>) {
    const tx = this.prisma.tx(market);
    const where = {
      ...this.scope(market),
      ...(filter.status === undefined ? {} : { status: filter.status }),
    };
    const [rows, total] = await Promise.all([
      tx.feedbackProblem.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: filter.skip,
        take: filter.take,
      }),
      tx.feedbackProblem.count({ where }),
    ]);
    return { items: rows.map(problemOf), total };
  }

  // -- requests ---------------------------------------------------------------------------------

  async insertRequest(market: MarketContext, request: WindowRequest): Promise<void> {
    await this.prisma.tx(market).feedbackRequest.create({
      data: {
        ...this.scope(market),
        id: request.id,
        deliveryId: request.deliveryId,
        merchantId: request.merchantId,
        kind: request.kind,
        windowStart: toDate(request.windowStart),
        windowEnd: toDate(request.windowEnd),
        status: request.status,
        createdAt: toDate(request.createdAt),
        closedBy: request.closedBy,
        closedAt: maybeDate(request.closedAt),
        version: request.version,
      },
    });
  }

  async request(market: MarketContext, id: Id<'FeedbackRequest'>) {
    const row = await this.prisma.tx(market).feedbackRequest.findFirst({
      where: { ...this.scope(market), id },
    });
    return row === null ? undefined : requestOf(row);
  }

  async requestsOf(market: MarketContext, deliveryId: string) {
    const rows = await this.prisma.tx(market).feedbackRequest.findMany({
      where: { ...this.scope(market), deliveryId },
      orderBy: { createdAt: 'asc' },
      take: MAX_PER_DELIVERY,
    });
    return rows.map(requestOf);
  }

  async updateRequest(market: MarketContext, request: WindowRequest, expectedVersion: number) {
    const updated = await this.prisma.tx(market).feedbackRequest.updateMany({
      where: { ...this.scope(market), id: request.id, version: expectedVersion },
      data: {
        status: request.status,
        closedBy: request.closedBy,
        closedAt: maybeDate(request.closedAt),
        version: request.version,
      },
    });
    return updated.count === 1;
  }

  async listRequests(market: MarketContext, filter: StatusFilter<RequestStatus>) {
    const tx = this.prisma.tx(market);
    const where = {
      ...this.scope(market),
      ...(filter.status === undefined ? {} : { status: filter.status }),
    };
    const [rows, total] = await Promise.all([
      tx.feedbackRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: filter.skip,
        take: filter.take,
      }),
      tx.feedbackRequest.count({ where }),
    ]);
    return { items: rows.map(requestOf), total };
  }

  // -- tips -------------------------------------------------------------------------------------

  async insertTip(market: MarketContext, tip: Tip): Promise<boolean> {
    try {
      await this.prisma.tx(market).feedbackTip.create({
        data: {
          ...this.scope(market),
          id: tip.id,
          deliveryId: tip.deliveryId,
          courierId: tip.courierId,
          amount: BigInt(tip.amount),
          currency: tip.currency,
          status: tip.status,
          provider: tip.provider,
          providerRef: tip.providerRef,
          createdAt: toDate(tip.createdAt),
          paidAt: maybeDate(tip.paidAt),
          version: tip.version,
        },
      });
      return true;
    } catch (error) {
      // One tip pending or paid per delivery (a partial unique index).
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }

  async tipsOf(market: MarketContext, deliveryId: string) {
    const rows = await this.prisma.tx(market).feedbackTip.findMany({
      where: { ...this.scope(market), deliveryId },
      orderBy: { createdAt: 'asc' },
      take: MAX_PER_DELIVERY,
    });
    return rows.map(tipOf);
  }

  async updateTip(market: MarketContext, tip: Tip, expectedVersion: number) {
    const updated = await this.prisma.tx(market).feedbackTip.updateMany({
      where: { ...this.scope(market), id: tip.id, version: expectedVersion },
      data: {
        status: tip.status,
        provider: tip.provider,
        providerRef: tip.providerRef,
        paidAt: maybeDate(tip.paidAt),
        version: tip.version,
      },
    });
    return updated.count === 1;
  }

  async listTips(market: MarketContext, skip: number, take: number) {
    const tx = this.prisma.tx(market);
    const where = this.scope(market);
    const [rows, total] = await Promise.all([
      tx.feedbackTip.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      tx.feedbackTip.count({ where }),
    ]);
    return { items: rows.map(tipOf), total };
  }

  // -- retention --------------------------------------------------------------------------------

  async purge(
    market: MarketContext,
    cutoffs: { readonly instructions: Temporal.Instant; readonly feedback: Temporal.Instant },
    batch: number,
  ): Promise<PurgeCounts> {
    const tx = this.prisma.tx(market);
    const scope = this.scope(market);
    const instructions = toDate(cutoffs.instructions);
    const feedback = toDate(cutoffs.feedback);
    const preferences = await tx.feedbackPreference.findMany({
      where: { ...scope, updatedAt: { lt: instructions } },
      select: { deliveryId: true },
      take: batch,
    });
    const ratings = await tx.feedbackRating.findMany({
      where: { ...scope, createdAt: { lt: feedback } },
      select: { id: true },
      take: batch,
    });
    const problems = await tx.feedbackProblem.findMany({
      where: { ...scope, createdAt: { lt: feedback } },
      select: { id: true },
      take: batch,
    });
    const requests = await tx.feedbackRequest.findMany({
      where: { ...scope, createdAt: { lt: feedback } },
      select: { id: true },
      take: batch,
    });
    const removed = await Promise.all([
      tx.feedbackPreference.deleteMany({
        where: { ...scope, deliveryId: { in: preferences.map((row) => row.deliveryId) } },
      }),
      tx.feedbackRating.deleteMany({
        where: { ...scope, id: { in: ratings.map((row) => row.id) } },
      }),
      tx.feedbackProblem.deleteMany({
        where: { ...scope, id: { in: problems.map((row) => row.id) } },
      }),
      tx.feedbackRequest.deleteMany({
        where: { ...scope, id: { in: requests.map((row) => row.id) } },
      }),
    ]);
    return {
      preferences: removed[0].count,
      ratings: removed[1].count,
      problems: removed[2].count,
      requests: removed[3].count,
    };
  }
}

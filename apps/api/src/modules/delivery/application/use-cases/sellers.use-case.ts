import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_MANAGE, SELLER_VIEW } from '../../contracts/permissions';
import { sellerProfileUpdatedAudit } from '../../domain/audit-actions';
import {
  assertProfileVersion,
  latePickupsOf,
  MAX_LATE_PICKUPS,
  profileText,
  SELLER_ROW_CAP,
  sellerDays,
  sellerRow,
  sellerRows,
  sellerWindowStart,
  type LatePickup,
  type SellerDay,
  type SellerProfile,
  type SellerRange,
  type SellerRow,
} from '../../domain/sellers';
import { ACCESS_DENIED, isAdmin } from '../deliveries';
import { refusingBrokenRules, type DeliveryFailure } from '../failure';
import type { MarketSettingsProvider } from '../ports';
import type { SellerProfileRepository, SellerReader, StoredSellerProfile } from '../seller-ports';

export interface SellerDependencies {
  readonly sellers: SellerReader;
  readonly profiles: SellerProfileRepository;
  readonly markets: MarketSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly audit: AuditWriter;
}

/** The refusal of a seller nobody booked for in the window and nobody keeps a profile of. */
const SELLER_NOT_FOUND: DeliveryFailure = Object.freeze({
  code: 'seller.not-found',
  message: 'No such seller',
});

export interface ListSellersInput {
  readonly days: SellerRange;
  /** Part of the seller key, lower case. */
  readonly q?: string;
}

export interface SellerList {
  readonly days: SellerRange;
  readonly truncated: boolean;
  readonly sellers: readonly SellerRow[];
}

/**
 * The sellers (pickup points) of the marketplace with what they booked in the last `days` days
 * (the Market's days, today included): deliveries, outcomes, failure rate and late pickups.
 * Rule `permissions [delivery.seller.view]`, admins only. Reads at most 10 000 bookings.
 */
export class ListSellers extends UseCase<ListSellersInput, SellerList, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.list-sellers',
    rule: { kind: 'permissions', allOf: [SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListSellersInput,
  ): Promise<Result<SellerList, DeliveryFailure>> {
    if (!isAdmin(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    const now = this.deps.clock.now();
    const since = sellerWindowStart(input.days, now, settings.timezone);
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const read = await this.deps.sellers.bookedSince(market, since, { limit: SELLER_ROW_CAP });
        return ok({
          days: input.days,
          truncated: read.truncated,
          sellers: sellerRows(read.bookings, input.q, settings.sellers.latePickupMinutes, now),
        });
      },
      { readOnly: true },
    );
  }
}

export interface ViewSellerInput {
  /** The seller key: trimmed, lower case. */
  readonly sellerKey: string;
  readonly days: SellerRange;
}

export interface SellerDetail {
  readonly seller: SellerRow;
  readonly profile: SellerProfile | null;
  readonly latePickups: readonly LatePickup[];
  readonly byDay: readonly SellerDay[];
}

/**
 * One seller: its row, its ops profile, its newest late pickups and its per-day series.
 * `seller.not-found` when it has no booking in the window and no profile. Rule
 * `permissions [delivery.seller.view]`, admins only.
 */
export class ViewSeller extends UseCase<ViewSellerInput, SellerDetail, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-seller',
    rule: { kind: 'permissions', allOf: [SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ViewSellerInput,
  ): Promise<Result<SellerDetail, DeliveryFailure>> {
    if (!isAdmin(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    const threshold = settings.sellers.latePickupMinutes;
    const now = this.deps.clock.now();
    const since = sellerWindowStart(input.days, now, settings.timezone);
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<SellerDetail, DeliveryFailure>> => {
        const { bookings } = await this.deps.sellers.bookedSince(market, since, {
          sellerKey: input.sellerKey,
          limit: SELLER_ROW_CAP,
        });
        const profile = await this.deps.profiles.find(market, input.sellerKey);
        let row = sellerRow(input.sellerKey, bookings, threshold, now);
        if (row === undefined) {
          if (profile === undefined) return err(SELLER_NOT_FOUND);
          row = await this.quietRow(context, input.sellerKey, profile);
        }
        const own = bookings.filter((b) => b.contactName.trim().toLowerCase() === input.sellerKey);
        return ok({
          seller: row,
          profile: profile === undefined ? null : profileOf(profile),
          latePickups: latePickupsOf(own, threshold, now).slice(0, MAX_LATE_PICKUPS),
          byDay: sellerDays(own, input.days, threshold, now, settings.timezone),
        });
      },
      { readOnly: true },
    );
  }

  /** The row of a seller with a profile but no booking in the window: zero counts, its last booking's address. */
  private async quietRow(
    context: CallContext,
    sellerKey: string,
    profile: StoredSellerProfile,
  ): Promise<SellerRow> {
    const latest = await this.deps.sellers.latestBooking(context.market, sellerKey);
    return {
      sellerKey,
      name: latest?.contactName.trim() ?? sellerKey,
      pickupAddress: latest?.pickupAddress ?? '',
      pickupSuburb: latest?.pickupSuburb ?? null,
      pickupPostcode: latest?.pickupPostcode ?? '',
      deliveries: 0,
      delivered: 0,
      failed: 0,
      cancelled: 0,
      failureRatePercent: 0,
      latePickups: 0,
      lastBookedAt: latest?.createdAt ?? profile.updatedAt,
    };
  }
}

/** The profile as the domain knows it: without the id the audit names. */
function profileOf(stored: StoredSellerProfile): SellerProfile {
  return {
    hours: stored.hours,
    handoverNotes: stored.handoverNotes,
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy,
    version: stored.version,
  };
}

export interface SaveSellerProfileInput {
  readonly sellerKey: string;
  readonly hours: string | null | undefined;
  readonly handoverNotes: string | null | undefined;
  /** 0 to create the profile, otherwise the version read. */
  readonly expectedVersion: number;
}

/**
 * Saves a seller's ops profile (opening hours, handover notes: plain text, blank means none),
 * over the version the panel read (0 creates it): `seller.version-conflict` when it moved. The
 * seller must have booked at least once (`seller.not-found`). Audited
 * (`delivery.seller-profile.updated`: whether each text is set, never the text). Rule
 * `permissions [delivery.seller.manage]`, admins only.
 */
export class SaveSellerProfile extends UseCase<
  SaveSellerProfileInput,
  SellerProfile,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.save-seller-profile',
    rule: { kind: 'permissions', allOf: [SELLER_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SaveSellerProfileInput,
  ): Promise<Result<SellerProfile, DeliveryFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return Promise.resolve(err(ACCESS_DENIED));
    }
    const admin = actor.accountId;
    const { market } = context;
    const { sellers, profiles, ids, audit } = this.deps;
    const hours = profileText(input.hours);
    const handoverNotes = profileText(input.handoverNotes);
    const now = this.deps.clock.now();
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<SellerProfile, DeliveryFailure>> => {
          const stored = await profiles.find(market, input.sellerKey);
          assertProfileVersion(stored, input.expectedVersion);
          if (
            stored === undefined &&
            (await sellers.latestBooking(market, input.sellerKey)) === undefined
          ) {
            return err(SELLER_NOT_FOUND);
          }
          const saved: SellerProfile = {
            hours,
            handoverNotes,
            updatedAt: now,
            updatedBy: admin,
            version: input.expectedVersion + 1,
          };
          let id: Id<'SellerProfile'>;
          let written: boolean;
          if (stored === undefined) {
            id = ids.next<'SellerProfile'>();
            written = await profiles.create(market, {
              ...saved,
              id,
              sellerKey: input.sellerKey,
            });
          } else {
            id = stored.id;
            written = await profiles.update(market, input.sellerKey, stored.version, saved);
          }
          // A parallel save won the version: the same refusal as a stale read.
          if (!written) assertProfileVersion({ version: -1 }, input.expectedVersion);
          await audit.record(
            context,
            sellerProfileUpdatedAudit.entry(id, {
              after: {
                hoursSet: hours !== null,
                handoverNotesSet: handoverNotes !== null,
                version: saved.version,
              },
            }),
          );
          return ok(saved);
        },
      ),
    );
  }
}

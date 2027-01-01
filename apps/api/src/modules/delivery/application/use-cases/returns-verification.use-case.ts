import { Logger } from '@nestjs/common';
import { Temporal, err, ok } from '@mondapac-drive/shared-kernel';
import type {
  CallContext,
  Id,
  IdGenerator,
  MarketContext,
  Result,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  ObjectStoreUnavailableError,
  type ObjectStore,
} from '../../../../platform/storage/object-store';
import {
  ASSIGNMENT_REPORT,
  ASSIGNMENT_VIEW,
  DELIVERY_VIEW,
  PROOF_VIEW,
} from '../../contracts/permissions';
import { idImageViewedAudit } from '../../domain/audit-actions';
import {
  checkOrderPart,
  NO_CONSOLIDATION,
  positionIn,
  type ConsolidationMode,
  type OrderPosition,
} from '../../domain/consolidation';
import { applyDeliveryEvent, type DeliveryState } from '../../domain/delivery';
import { isFinal, type DeliveryEventType, type DeliveryStatus } from '../../domain/delivery-status';
import type { MarketDeliverySettings } from '../../domain/market-settings';
import { NO_RETURNS, type DeliveryKind, type ReturnTerms } from '../../domain/returns';
import {
  checkVerification,
  DOCUMENT_TYPES,
  NO_VERIFICATION,
  REFUSAL_REASONS,
  verificationMissing,
  type DocumentType,
  type RefusalReason,
  type VerificationMethod,
  type VerificationRequirement,
  type VerificationSubmission,
} from '../../domain/verification';
import {
  ACCESS_DENIED,
  courierOf,
  isAdmin,
  notFound,
  saveChange,
  type DeliveryAccessDependencies,
} from '../deliveries';
import { refusingBrokenRules, type DeliveryFailure } from '../failure';
import type {
  DeliveryTerms,
  DeliveryTermsRepository,
  IdCheckRecord,
  IdImageRecord,
  MarketSettingsProvider,
} from '../ports';
import { IdImageSlotTaken } from '../ports';
import { sniffPhotoType } from './upload-proof-photo.use-case';
import type { DeliveryRef } from './merchant-deliveries.use-case';

// Returns, multi-seller orders and the ID and age check at the door (package 102).

export interface ChecksDependencies extends DeliveryAccessDependencies {
  readonly terms: DeliveryTermsRepository;
  readonly ids: IdGenerator;
  readonly audit: AuditWriter;
  readonly files: ObjectStore;
}

/** The Market's package 102 settings, with the defaults of a file that has none. */
export function checkSettingsOf(settings: MarketDeliverySettings) {
  return {
    returns: settings.returns ?? NO_RETURNS,
    consolidation: settings.consolidation ?? NO_CONSOLIDATION,
    verification: settings.verification ?? NO_VERIFICATION,
  };
}

// ---------------------------------------------------------------------------------------------
// Booking

/** What a booking asks beyond a plain delivery. */
export interface BookingExtras {
  readonly orderReference?: string;
  readonly itemCategories?: readonly string[];
}

/**
 * The terms to store with a new delivery, or undefined for a plain one (no return, no order, no
 * category). The requirement is worked out before pricing, so a refused category costs no quote.
 */
export function termsOfBooking(
  delivery: Pick<DeliveryState, 'id' | 'merchantId' | 'createdAt'>,
  extras: BookingExtras,
  ret: ReturnTerms | undefined,
  requirement: VerificationRequirement | undefined,
): DeliveryTerms | undefined {
  const categories = [...new Set(extras.itemCategories ?? [])].sort();
  if (ret === undefined && extras.orderReference === undefined && categories.length === 0) {
    return undefined;
  }
  return {
    deliveryId: delivery.id,
    merchantId: delivery.merchantId,
    kind: ret === undefined ? 'delivery' : 'return',
    ...(ret === undefined ? {} : { return: ret }),
    ...(extras.orderReference === undefined ? {} : { orderReference: extras.orderReference }),
    categories,
    ...(requirement === undefined ? {} : { verification: requirement }),
    createdAt: delivery.createdAt,
  };
}

/**
 * In the booking's unit, before the insert: a part of a merchant order may join it (the
 * Market's pickups limit, the same drop-off and mode). Nothing is checked while consolidation is
 * off: the order reference is kept, and acts on nothing.
 */
export async function checkJoinOrder(
  terms: DeliveryTermsRepository,
  markets: MarketSettingsProvider | undefined,
  market: MarketContext,
  delivery: DeliveryState,
  orderReference: string | undefined,
): Promise<void> {
  if (orderReference === undefined || markets === undefined) return;
  const { consolidation } = checkSettingsOf(markets.get(market.marketId));
  if (consolidation.mode === 'off') return;
  const parts = await terms.orderParts(market, delivery.merchantId, orderReference);
  checkOrderPart(consolidation, parts, { dropoff: delivery.dropoff.point, mode: delivery.mode });
}

// ---------------------------------------------------------------------------------------------
// The courier at the door

/** The Market's local date of an instant. */
function localDate(settings: MarketDeliverySettings, at: Temporal.Instant) {
  return at.toZonedDateTimeISO(settings.timezone).toPlainDate();
}

/** Whether the current attempt has a passed check. */
function passedThisAttempt(
  checks: readonly IdCheckRecord[],
  delivery: Pick<DeliveryState, 'attempt' | 'courierId' | 'history'>,
): boolean {
  // The courier who hands over is the one who checked, at this arrival at the door: an arrival
  // undone and recorded again asks for a new check (Hassan L4).
  const arrived = delivery.history.findLast((entry) => entry.type === 'arrived_at_dropoff')?.at;
  return checks.some(
    (check) =>
      check.attempt === delivery.attempt &&
      check.courierId === delivery.courierId &&
      check.outcome === 'passed' &&
      (arrived === undefined || Temporal.Instant.compare(check.at, arrived) >= 0),
  );
}

/**
 * The refusal of `delivered` on a delivery whose items need an ID check (package 102) while the
 * current attempt has none that passed; checked in the report's unit, before a PIN is counted.
 */
export async function verificationRefusal(
  terms: DeliveryTermsRepository | undefined,
  market: MarketContext,
  delivery: DeliveryState,
  type: DeliveryEventType,
): Promise<DeliveryFailure | undefined> {
  if (type !== 'delivered' || terms === undefined) return undefined;
  const found = await terms.find(market, delivery.id);
  if (found?.verification === undefined) return undefined;
  const checks = await terms.checksOf(market, delivery.id, delivery.attempt);
  return verificationMissing(found.verification, passedThisAttempt(checks, delivery));
}

/** What the courier's job shows about returns, the order and the ID check. */
export interface AssignmentChecks {
  readonly kind: DeliveryKind;
  readonly returnType?: string;
  readonly order?: OrderPosition;
  readonly verification?: {
    readonly categories: readonly string[];
    readonly minimumAge: number | null;
    readonly methods: readonly VerificationMethod[];
    readonly documentTypes: readonly DocumentType[];
    readonly refusalReasons: readonly RefusalReason[];
    readonly askLast4AndExpiry: boolean;
    readonly idPhotos: boolean;
    /** The outcome of the current attempt's last check; absent before any. */
    readonly outcome?: 'passed' | 'refused';
  };
}

async function assignmentChecks(
  deps: ChecksDependencies,
  market: MarketContext,
  delivery: DeliveryState,
): Promise<AssignmentChecks> {
  const found = await deps.terms.find(market, delivery.id);
  if (found === undefined) return { kind: 'delivery' };
  const { verification } = checkSettingsOf(deps.markets.get(market.marketId));
  const order =
    found.orderReference === undefined
      ? undefined
      : positionIn(
          await deps.terms.orderParts(market, found.merchantId, found.orderReference),
          delivery.id,
        );
  let checks: IdCheckRecord[] = [];
  if (found.verification !== undefined) {
    checks = await deps.terms.checksOf(market, delivery.id, delivery.attempt);
  }
  // What the courier's app shows: a pass only while it still counts for this arrival.
  const last = passedThisAttempt(checks, delivery)
    ? { outcome: 'passed' as const }
    : checks.filter((check) => check.outcome === 'refused').at(-1);
  return {
    kind: found.kind,
    ...(found.return === undefined ? {} : { returnType: found.return.type }),
    ...(order === undefined || order.pickups < 2 ? {} : { order }),
    ...(found.verification === undefined
      ? {}
      : {
          verification: {
            categories: found.verification.categories,
            minimumAge: found.verification.minimumAge,
            methods: verification.methods,
            documentTypes: DOCUMENT_TYPES,
            refusalReasons: REFUSAL_REASONS,
            askLast4AndExpiry: verification.keepLast4AndExpiry,
            idPhotos: verification.storeIdImages,
            ...(last === undefined ? {} : { outcome: last.outcome }),
          },
        }),
  };
}

/**
 * The courier's job: whether it is a return, its place in a multi-seller order, and the ID check
 * the drop-off needs with the Market's methods. Rule `permissions [delivery.assignment.view]`;
 * another courier's or an ended delivery answers `delivery.not-found`.
 */
export class ViewAssignmentChecks extends UseCase<DeliveryRef, AssignmentChecks, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-assignment-checks',
    rule: { kind: 'permissions', allOf: [ASSIGNMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChecksDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<AssignmentChecks, DeliveryFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (
          delivery === undefined ||
          delivery.courierId !== courierId ||
          isFinal(delivery.status)
        ) {
          return err(notFound(input.deliveryId));
        }
        return ok(await assignmentChecks(this.deps, market, delivery));
      },
      { readOnly: true },
    );
  }
}

export interface RecordIdCheckInput extends DeliveryRef {
  readonly check: VerificationSubmission;
}

export interface RecordedIdCheck {
  readonly outcome: 'passed' | 'refused';
  /** The delivery after the check: failed and returning after a refusal. */
  readonly status: DeliveryStatus;
}

/** The most checks one attempt records: enough to correct a typo, not a flood (Hassan L3). */
export const MAX_ID_CHECKS_PER_ATTEMPT = 5;

/** Where the courier checks the ID: at the drop-off. */
const CHECK_STATUSES: readonly DeliveryStatus[] = ['AT_DROPOFF'];

/**
 * The courier records the ID check at the drop-off. Rule `permissions
 * [delivery.assignment.report]`; only the courier of the delivery, only at the drop-off, only on a
 * delivery whose items need a check. A pass must meet the rule (an ID that has not expired, the
 * minimum age by the birth date on the Market's local date); only the result is kept, never the
 * birth date. A refusal fails the delivery with the reason and, while the Market says so, starts
 * the return to the pickup in the same unit.
 */
export class RecordIdCheck extends UseCase<RecordIdCheckInput, RecordedIdCheck, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.record-id-check',
    rule: { kind: 'permissions', allOf: [ASSIGNMENT_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChecksDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RecordIdCheckInput,
  ): Promise<Result<RecordedIdCheck, DeliveryFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    const { verification } = checkSettingsOf(settings);
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async (): Promise<Result<RecordedIdCheck, DeliveryFailure>> => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (
          delivery === undefined ||
          delivery.courierId !== courierId ||
          isFinal(delivery.status)
        ) {
          return err(notFound(input.deliveryId));
        }
        if (!CHECK_STATUSES.includes(delivery.status)) {
          return err({
            code: 'verification.wrong-stage',
            message: 'Check the ID at the drop-off, before the hand-over',
          });
        }
        const found = await this.deps.terms.find(market, delivery.id);
        if (found?.verification === undefined) {
          return err({
            code: 'verification.not-needed',
            message: 'This delivery needs no ID check',
          });
        }
        const earlier = await this.deps.terms.checksOf(market, delivery.id, delivery.attempt);
        if (earlier.length >= MAX_ID_CHECKS_PER_ATTEMPT) {
          return err({
            code: 'verification.too-many-checks',
            message: `An attempt records at most ${MAX_ID_CHECKS_PER_ATTEMPT} ID checks: call dispatch`,
          });
        }
        const now = this.deps.clock.now();
        const result = checkVerification(
          verification,
          found.verification,
          input.check,
          localDate(settings, now),
        );
        if (result.imageId !== null) {
          const image = await this.deps.terms.findImage(market, delivery.id, result.imageId);
          if (image === undefined || image.courierId !== courierId || image.purgedAt) {
            return err({
              code: 'verification.image-unknown',
              message: 'No ID photo with this reference was taken for this delivery',
            });
          }
        }
        await this.deps.terms.insertCheck(market, {
          ...result,
          id: this.deps.ids.next<'IdCheck'>(),
          deliveryId: delivery.id,
          attempt: delivery.attempt,
          courierId,
          at: now,
        });
        if (result.outcome === 'passed') {
          return ok({ outcome: 'passed', status: delivery.status });
        }
        // A refused hand-over: the delivery failed at the door, and goes back where it came from.
        const failed = applyDeliveryEvent(
          delivery,
          {
            type: 'delivery_failed',
            reason: `id-check-refused: ${result.refusalReason ?? 'other'}`,
          },
          now,
          settings,
        );
        await saveChange(this.deps, context, delivery, failed);
        if (!verification.refusalReturns) return ok({ outcome: 'refused', status: failed.status });
        const returning = applyDeliveryEvent(failed, { type: 'return_started' }, now, settings);
        await saveChange(this.deps, context, failed, returning);
        return ok({ outcome: 'refused', status: returning.status });
      }),
    );
  }
}

/** The largest ID photo, in bytes. */
export const MAX_ID_IMAGE_BYTES = 5 * 1024 * 1024;
/** The most ID photos one delivery takes. */
export const MAX_ID_IMAGES_PER_DELIVERY = 3;

const IMAGE_LIMIT = {
  code: 'id-image.limit-reached',
  message: `A delivery takes at most ${MAX_ID_IMAGES_PER_DELIVERY} ID photos, one at a time`,
} as const;

export interface UploadIdImageInput extends DeliveryRef {
  readonly bytes: Buffer;
}

/**
 * The courier photographs the recipient's ID at the drop-off, only while the Market keeps ID
 * photos (`verification.storeIdImages`) and only on a delivery that needs a check. Rule
 * `permissions [delivery.assignment.report]`. A JPEG or PNG by its first bytes, at most
 * {@link MAX_ID_IMAGE_BYTES}, at most {@link MAX_ID_IMAGES_PER_DELIVERY} per delivery. The bytes go
 * to private storage under a key built here and are deleted after `imageRetentionDays`; the
 * answer is the photo's id, which the check takes as `imageId`.
 */
export class UploadIdImage extends UseCase<
  UploadIdImageInput,
  { readonly imageId: string },
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.upload-id-image',
    rule: { kind: 'permissions', allOf: [ASSIGNMENT_REPORT.key] },
  };

  readonly #logger = new Logger('UploadIdImage');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChecksDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: UploadIdImageInput,
  ): Promise<Result<{ readonly imageId: string }, DeliveryFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const { verification } = checkSettingsOf(this.deps.markets.get(market.marketId));
    if (!verification.storeIdImages) {
      return err({ code: 'verification.image-off', message: 'ID photos are not kept here' });
    }
    if (input.bytes.length === 0 || input.bytes.length > MAX_ID_IMAGE_BYTES) {
      return err({
        code: 'id-image.too-large',
        message: `An ID photo is at most ${MAX_ID_IMAGE_BYTES} bytes`,
      });
    }
    const mediaType = sniffPhotoType(input.bytes);
    if (mediaType === undefined) {
      return err({ code: 'id-image.unsupported-type', message: 'Send a JPEG or PNG photo' });
    }
    const allowed = async (): Promise<boolean> => {
      const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
      if (
        delivery === undefined ||
        delivery.courierId !== courierId ||
        !CHECK_STATUSES.includes(delivery.status)
      ) {
        return false;
      }
      return (await this.deps.terms.find(market, delivery.id))?.verification !== undefined;
    };
    // Checked before the bytes are stored, so a stranger's upload never reaches storage.
    const checked = await this.deps.unitOfWork.run(market, async () => ok(await allowed()), {
      readOnly: true,
    });
    if (!checked.ok || !checked.value) return err(notFound(input.deliveryId));

    const now = this.deps.clock.now();
    const image: Omit<IdImageRecord, 'slot'> = {
      id: this.deps.ids.next<'IdImage'>(),
      deliveryId: input.deliveryId,
      courierId,
      mediaType,
      sizeBytes: input.bytes.length,
      createdAt: now,
      purgeAfter: now.add({ hours: verification.imageRetentionDays * 24 }),
    };
    const key = idImageKey(market, image);
    try {
      await this.deps.files.put(key, input.bytes);
    } catch (error) {
      if (!(error instanceof ObjectStoreUnavailableError)) throw error;
      return err({ code: 'id-image.storage-unavailable', message: 'Try again shortly' });
    }
    let saved: Result<{ readonly imageId: string }, DeliveryFailure>;
    try {
      saved = await this.deps.unitOfWork.run(market, async () => {
        if (!(await allowed())) return err(notFound(input.deliveryId));
        const taken = await this.deps.terms.countImages(market, input.deliveryId);
        if (taken >= MAX_ID_IMAGES_PER_DELIVERY) return err(IMAGE_LIMIT);
        // The slot is unique per delivery: of two uploads at once, one is refused (Hassan L2).
        await this.deps.terms.insertImage(market, { ...image, slot: taken + 1 });
        return ok({ imageId: image.id });
      });
    } catch (error) {
      await this.deps.files.delete(key);
      if (error instanceof IdImageSlotTaken) return err(IMAGE_LIMIT);
      throw error;
    }
    if (!saved.ok) {
      await this.deps.files.delete(key);
      return saved;
    }
    this.#logger.log({
      msg: 'delivery.id-image.stored',
      deliveryId: input.deliveryId,
      imageId: image.id,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return saved;
  }
}

/** The private storage key of an ID photo: made of ids only. */
function idImageKey(market: MarketContext, image: Pick<IdImageRecord, 'deliveryId' | 'id'>) {
  return `delivery-id/${market.marketId}/${image.deliveryId}/${image.id}`;
}

// ---------------------------------------------------------------------------------------------
// The panel

/** What the delivery page shows about returns, the order and the ID checks. */
export interface DeliveryChecksView {
  readonly kind: DeliveryKind;
  readonly return?: ReturnTerms;
  readonly orderReference?: string;
  /** The open parts of the merchant order, in booking order (this one included). */
  readonly orderParts: readonly {
    readonly deliveryId: string;
    readonly number?: number;
    readonly status: DeliveryStatus;
  }[];
  /** The returns booked of this delivery. */
  readonly returns: readonly string[];
  readonly categories: readonly string[];
  readonly verification?: VerificationRequirement;
  readonly checks: readonly (Omit<IdCheckRecord, 'imageId'> & { readonly hasImage: boolean })[];
}

/**
 * An admin reads a delivery's return, order and ID checks. Rule `permissions
 * [delivery.delivery.view]`. The checks hold no birth date; an ID photo is only named (opened
 * with {@link ViewIdImage}, audited).
 */
export class ViewDeliveryChecks extends UseCase<DeliveryRef, DeliveryChecksView, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-delivery-checks',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChecksDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryChecksView, DeliveryFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined) return err(notFound(input.deliveryId));
        const [found, checks, returns] = [
          await this.deps.terms.find(market, delivery.id),
          await this.deps.terms.checksOf(market, delivery.id),
          await this.deps.terms.returnsOf(market, delivery.id),
        ];
        const parts =
          found?.orderReference === undefined
            ? []
            : await this.deps.terms.orderParts(market, found.merchantId, found.orderReference);
        return ok({
          kind: found?.kind ?? 'delivery',
          ...(found?.return === undefined ? {} : { return: found.return }),
          ...(found?.orderReference === undefined ? {} : { orderReference: found.orderReference }),
          orderParts: parts.map((part) => ({
            deliveryId: part.deliveryId,
            ...(part.number === undefined ? {} : { number: part.number }),
            status: part.status,
          })),
          returns,
          categories: found?.categories ?? [],
          ...(found?.verification === undefined ? {} : { verification: found.verification }),
          checks: checks.map(({ imageId, ...check }) => ({ ...check, hasImage: imageId !== null })),
        });
      },
      { readOnly: true },
    );
  }
}

export interface IdImageRef extends DeliveryRef {
  readonly imageId: Id<'IdImage'>;
}

/**
 * An admin opens an ID photo of a delivery: the bytes from private storage, never a link. Rule
 * `permissions [delivery.proof.view]`. Every opening is audited (`delivery.id-image.viewed`)
 * before the bytes are read; a purged photo or one of another delivery answers
 * `id-image.not-found`.
 */
export class ViewIdImage extends UseCase<
  IdImageRef,
  { readonly mediaType: string; readonly bytes: Buffer },
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-id-image',
    rule: { kind: 'permissions', allOf: [PROOF_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChecksDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: IdImageRef,
  ): Promise<Result<{ readonly mediaType: string; readonly bytes: Buffer }, DeliveryFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const gone: DeliveryFailure = { code: 'id-image.not-found', message: 'No such ID photo' };
    const found = await this.deps.unitOfWork.run(market, async () => {
      const image = await this.deps.terms.findImage(market, input.deliveryId, input.imageId);
      if (image === undefined || image.purgedAt !== undefined) return err(gone);
      await this.deps.audit.record(
        context,
        idImageViewedAudit.entry(input.deliveryId, { after: { imageId: image.id } }),
      );
      return ok(image);
    });
    if (!found.ok) return found;
    try {
      const bytes = await this.deps.files.get(idImageKey(market, found.value));
      if (bytes === null) return err(gone);
      return ok({ mediaType: found.value.mediaType, bytes });
    } catch (error) {
      if (error instanceof ObjectStoreUnavailableError) {
        return err({ code: 'id-image.storage-unavailable', message: 'Try again shortly' });
      }
      throw error;
    }
  }
}

const IMAGE_PURGE_BATCH = 100;
const MAX_IMAGE_PURGE_BATCHES = 20;

/**
 * Retention of ID photos and details (Privacy Act): the photos whose `purgeAfter` has passed are
 * deleted from storage and marked purged, and the ID's last four and expiry of checks older than
 * `imageRetentionDays` are cleared. Rule `system` (the hourly job, per Market). Answers how many.
 */
export class PurgeIdImages extends UseCase<Record<string, never>, number, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.purge-id-images',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChecksDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<number, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const now = this.deps.clock.now();
    let total = 0;
    for (let batch = 0; batch < MAX_IMAGE_PURGE_BATCHES; batch += 1) {
      const due = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.terms.imagesDue(market, now, IMAGE_PURGE_BATCH)),
        { readOnly: true },
      );
      if (!due.ok || due.value.length === 0) break;
      for (const image of due.value) {
        // The bytes first: a failed delete leaves the row due, so the next run tries again.
        await this.deps.files.delete(idImageKey(market, image));
        await this.deps.unitOfWork.run(market, async () => {
          await this.deps.terms.markPurged(market, image.id, now);
          return ok(undefined);
        });
        total += 1;
      }
      if (due.value.length < IMAGE_PURGE_BATCH) break;
    }
    // The ID's last four and expiry go after the same days as the photos (Hassan M2, APP 11.2).
    const { verification } = checkSettingsOf(this.deps.markets.get(market.marketId));
    const before = now.subtract({ hours: verification.imageRetentionDays * 24 });
    const cleared = await this.deps.unitOfWork.run(market, async () =>
      ok(await this.deps.terms.clearDocumentDetails(market, before)),
    );
    return ok(total + (cleared.ok ? cleared.value : 0));
  }
}

// ---------------------------------------------------------------------------------------------
// Dispatch

/** The parts of a delivery's merchant order, for dispatch (package 102). */
export interface OrderGroup {
  readonly mode: ConsolidationMode;
  /** Every open part, this one included, oldest booking first; empty when not in an order. */
  readonly parts: readonly {
    readonly deliveryId: Id<'Delivery'>;
    readonly status: DeliveryStatus;
    readonly courierId?: string;
  }[];
}

/**
 * Dispatch reads the merchant order of a delivery to keep its parts with one courier. Rule
 * `system`: ids and statuses only.
 */
export class DeliveryOrderGroupView extends UseCase<DeliveryRef, OrderGroup, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.order-group-view',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChecksDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<OrderGroup, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const { consolidation } = checkSettingsOf(this.deps.markets.get(market.marketId));
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<OrderGroup, DeliveryFailure>> => {
        const found = await this.deps.terms.find(market, input.deliveryId);
        if (found?.orderReference === undefined || consolidation.mode === 'off') {
          return ok({ mode: consolidation.mode, parts: [] });
        }
        const parts = await this.deps.terms.orderParts(
          market,
          found.merchantId,
          found.orderReference,
        );
        return ok({
          mode: consolidation.mode,
          parts: parts.map((part) => ({
            deliveryId: part.deliveryId,
            status: part.status,
            ...(part.courierId === undefined ? {} : { courierId: part.courierId }),
          })),
        });
      },
      { readOnly: true },
    );
  }
}

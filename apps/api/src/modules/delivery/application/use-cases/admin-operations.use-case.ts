import { err, ok } from '@mondapac-drive/shared-kernel';
import type {
  CallContext,
  Id,
  IdGenerator,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  ObjectStoreUnavailableError,
  type ObjectStore,
} from '../../../../platform/storage/object-store';
import {
  CREDIT_REQUEST,
  DELIVERY_MANAGE,
  DELIVERY_VIEW,
  PROOF_VIEW,
} from '../../contracts/permissions';
import {
  assertCreditBillable,
  assertCreditCeiling,
  assertCreditShare,
  changedFields,
  creditAmount,
  deliveredAt,
  editDropoff,
  isLate,
  failureEntry,
  markFailed,
  promisedBy,
  rebookedReference,
  searchFor,
  type ActivityKind,
  type DeliverySearchQuery,
  type CreditShare,
  type DropoffChanges,
  type FailureReason,
} from '../../domain/admin-operations';
import type { DeliveryStatus } from '../../domain/delivery-status';
import { DeliveryDomainError } from '../../domain/errors';
import {
  bookedAgainAudit,
  creditRequestedAudit,
  dropoffEditedAudit,
  markedFailedAudit,
  proofPhotoViewedAudit,
  reattemptStartedAudit,
  returnStartedAudit,
} from '../../domain/audit-actions';
import {
  applyDeliveryEvent,
  createDelivery,
  type DeliveryEventInput,
  type DeliveryState,
} from '../../domain/delivery';
import type { DeliveryWindow } from '../../domain/schedule';
import { DELIVERY_CREDIT_REQUESTED, bookedEvent } from '../../domain/events/delivery-events';
import {
  ACCESS_DENIED,
  isAdmin,
  notFound,
  saveChange,
  type DeliveryAccessDependencies,
} from '../deliveries';
import { refusingBrokenRules, type DeliveryFailure } from '../failure';
import type { DeliveryPricing } from '../pricing';
import type {
  DeliveryActivityEntry,
  DeliveryActivityRepository,
  DeliveryCounts,
  ProofPhoto,
  ProofPhotoRepository,
} from '../ports';
import type { DeliveryRef } from './merchant-deliveries.use-case';

/** The statuses whose delivery may be booked again: it did not reach the recipient. */
const REBOOKABLE: ReadonlySet<DeliveryStatus> = new Set([
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED',
]);

/** Timeline entries read to find an earlier credit request. */
const MAX_TIMELINE_SCAN = 1000;

export type { DeliveryActivityEntry, DeliveryCounts, DeliverySearchQuery, ProofPhoto };

/** What the admin operations on one delivery are built with. */
export interface DeliveryOperationsDependencies extends DeliveryAccessDependencies {
  readonly activity: DeliveryActivityRepository;
  readonly photos: ProofPhotoRepository;
  readonly files: ObjectStore;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly pricing: DeliveryPricing;
}

/** The newest timeline entries the detail shows. */
export const ACTIVITY_LIMIT = 100;

/** The account of the signed-in admin; null for any other actor. */
function adminOf(context: CallContext): Id<'Account'> | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
}

function activityEntry(
  deps: Pick<DeliveryOperationsDependencies, 'ids'>,
  deliveryId: Id<'Delivery'>,
  author: Id<'Account'>,
  kind: ActivityKind,
  at: Temporal.Instant,
  body?: string,
): DeliveryActivityEntry {
  return {
    id: deps.ids.next<'DeliveryActivity'>(),
    deliveryId,
    authorAccountId: author,
    kind,
    ...(body === undefined || body === '' ? {} : { body }),
    createdAt: at,
  };
}

/**
 * Runs one admin change on one delivery in a read-write unit: reads it (missing answers
 * `delivery.not-found`), lets `change` decide, and turns a broken domain rule into a refusal.
 */
function changeDelivery<T>(
  deps: DeliveryOperationsDependencies,
  market: MarketContext,
  deliveryId: Id<'Delivery'>,
  change: (delivery: DeliveryState) => Promise<Result<T, DeliveryFailure>>,
): Promise<Result<T, DeliveryFailure>> {
  return deps.unitOfWork.run(market, () =>
    refusingBrokenRules(async () => {
      const delivery = await deps.deliveries.findById(market, deliveryId);
      if (delivery === undefined) return err(notFound(deliveryId));
      return change(delivery);
    }),
  );
}

/** A refusal when the delivery changed since the page was read (`expectedVersion`). */
const STALE: DeliveryFailure = Object.freeze({
  code: 'delivery.conflict',
  message: 'The delivery changed meanwhile; read it again',
});

// ---------------------------------------------------------------------------------------------
// Reads

/** How many deliveries match a search in each status and need attention (the list's tabs). */
export class CountDeliveries extends UseCase<DeliverySearchQuery, DeliveryCounts, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.count-deliveries',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliverySearchQuery,
  ): Promise<Result<DeliveryCounts, DeliveryFailure>> {
    if (!isAdmin(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const search = searchFor(input, this.deps.markets.get(market.marketId).timezone);
    return this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.deliveries.count(market, search)),
      { readOnly: true },
    );
  }
}

/** One delivery as the panel's detail page shows it. */
export interface DeliveryDetail {
  readonly delivery: DeliveryState;
  readonly promisedBy: Temporal.Instant;
  readonly late: boolean;
  /** The cold-chain limit of the parcel's temperature; absent for an ambient parcel. */
  readonly coldChainLimitCelsius?: number;
  /** The proof photos: ids and times only, the bytes through {@link ViewProofPhoto}. */
  readonly proofPhotos: readonly Pick<ProofPhoto, 'id' | 'createdAt'>[];
  /** The newest timeline entries, newest first. */
  readonly activity: readonly DeliveryActivityEntry[];
}

/**
 * Any delivery of the Market with what the detail page needs around it: its promise and
 * lateness, the cold-chain limit, its proof photos (ids) and its operations timeline. Rule
 * `permissions [delivery.delivery.view]`.
 */
export class ViewDeliveryDetail extends UseCase<DeliveryRef, DeliveryDetail, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-delivery-detail',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryDetail, DeliveryFailure>> {
    if (!isAdmin(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { deliveries, activity, photos, markets, clock, unitOfWork } = this.deps;
    const settings = markets.get(market.marketId);
    return unitOfWork.run(
      market,
      async () => {
        const delivery = await deliveries.findById(market, input.deliveryId);
        if (delivery === undefined) return err(notFound(input.deliveryId));
        const [entries, stored] = await Promise.all([
          activity.listFor(market, delivery.id, ACTIVITY_LIMIT),
          photos.listFor(market, delivery.id),
        ]);
        const promise = promisedBy(delivery, settings);
        const temperature = delivery.parcel.temperature;
        return ok({
          delivery,
          promisedBy: promise,
          late: isLate(delivery.status, promise, deliveredAt(delivery), clock.now()),
          ...(temperature === 'ambient'
            ? {}
            : { coldChainLimitCelsius: settings.coldChain[temperature].maxCelsius }),
          proofPhotos: stored.map(({ id, createdAt }) => ({ id, createdAt })),
          activity: entries,
        });
      },
      { readOnly: true },
    );
  }
}

export interface ProofPhotoRef extends DeliveryRef {
  readonly photoId: Id<'ProofPhoto'>;
}

export interface ProofPhotoBytes {
  readonly mediaType: ProofPhoto['mediaType'];
  readonly bytes: Buffer;
}

/**
 * An admin opens one proof photo of a delivery: the bytes from private storage, never a link
 * to the store. Rule `permissions [delivery.proof.view]`. Every opening is written to the
 * delivery's timeline and audited (`delivery.proof-photo.viewed`) before the bytes are read; a
 * photo of another delivery answers `proof-photo.not-found`.
 */
export class ViewProofPhoto extends UseCase<ProofPhotoRef, ProofPhotoBytes, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-proof-photo',
    rule: { kind: 'permissions', allOf: [PROOF_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProofPhotoRef,
  ): Promise<Result<ProofPhotoBytes, DeliveryFailure>> {
    const admin = adminOf(context);
    if (admin === null) return err(ACCESS_DENIED);
    const { market } = context;
    const { photos, activity, audit, clock, files } = this.deps;
    const found = await changeDelivery(this.deps, market, input.deliveryId, async (delivery) => {
      const photo = await photos.findFor(market, delivery.id, input.photoId);
      if (photo === undefined) {
        return err({ code: 'proof-photo.not-found', message: 'No such proof photo' });
      }
      await activity.insert(
        market,
        activityEntry(this.deps, delivery.id, admin, 'proof-viewed', clock.now()),
      );
      await audit.record(
        context,
        proofPhotoViewedAudit.entry(delivery.id, { after: { photoId: photo.id } }),
      );
      return ok(photo);
    });
    if (!found.ok) return found;
    try {
      const bytes = await files.get(found.value.storageKey);
      if (bytes === null) {
        return err({ code: 'proof-photo.not-found', message: 'The photo is no longer stored' });
      }
      return ok({ mediaType: found.value.mediaType, bytes });
    } catch (error) {
      if (error instanceof ObjectStoreUnavailableError) {
        return err({ code: 'proof-photo.storage-unavailable', message: 'Try again shortly' });
      }
      throw error;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Changes

export interface AddNoteInput extends DeliveryRef {
  readonly body: string;
}

/** An admin adds an internal note to a delivery's timeline. Rule `[delivery.delivery.manage]`. */
export class AddDeliveryNote extends UseCase<AddNoteInput, DeliveryActivityEntry, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.add-delivery-note',
    rule: { kind: 'permissions', allOf: [DELIVERY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: AddNoteInput,
  ): Promise<Result<DeliveryActivityEntry, DeliveryFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return changeDelivery(this.deps, market, input.deliveryId, async (delivery) => {
      const entry = activityEntry(
        this.deps,
        delivery.id,
        admin,
        'note',
        this.deps.clock.now(),
        input.body.trim(),
      );
      await this.deps.activity.insert(market, entry);
      return ok(entry);
    });
  }
}

export interface EditDropoffInput extends DeliveryRef {
  readonly changes: DropoffChanges;
  /** The version the admin edited; a newer stored one is refused (`delivery.conflict`). */
  readonly expectedVersion?: number;
}

/**
 * An admin changes the drop-off contact or the courier's notes before pickup. Rule
 * `[delivery.delivery.manage]`. Audited with the names of the fields changed (no values); the
 * timeline says which fields. The courier app reads the new contact on its next read.
 */
export class EditDeliveryDropoff extends UseCase<EditDropoffInput, DeliveryState, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.edit-delivery-dropoff',
    rule: { kind: 'permissions', allOf: [DELIVERY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: EditDropoffInput,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { deliveries, activity, audit, clock } = this.deps;
    return changeDelivery(this.deps, market, input.deliveryId, async (delivery) => {
      if (input.expectedVersion !== undefined && input.expectedVersion !== delivery.version) {
        return err(STALE);
      }
      const fields = changedFields(delivery.dropoff, input.changes);
      const next = editDropoff(delivery, input.changes);
      await deliveries.update(market, next, delivery.version);
      await activity.insert(
        market,
        activityEntry(
          this.deps,
          delivery.id,
          admin,
          'dropoff-edited',
          clock.now(),
          fields.join(','),
        ),
      );
      await audit.record(
        context,
        dropoffEditedAudit.entry(delivery.id, {
          after: {
            contactName: fields.includes('contactName'),
            contactPhone: fields.includes('contactPhone'),
            notes: fields.includes('notes'),
          },
        }),
      );
      return ok(next);
    });
  }
}

/** Records a lifecycle step an admin took, with its outbox event, timeline entry and audit. */
async function recordAdminStep(
  deps: DeliveryOperationsDependencies,
  context: CallContext,
  admin: Id<'Account'>,
  delivery: DeliveryState,
  next: DeliveryState,
  kind: ActivityKind,
  body: string | undefined,
): Promise<void> {
  await saveChange(deps, context, delivery, next);
  await deps.activity.insert(
    context.market,
    activityEntry(deps, delivery.id, admin, kind, deps.clock.now(), body),
  );
}

export interface MarkFailedInput extends DeliveryRef {
  readonly reason: FailureReason;
  readonly note?: string;
}

/**
 * An admin marks a delivery failed at the door, with a reason, once the courier has the parcel
 * (picked up or at the drop-off; before pickup a delivery is cancelled instead). Rule
 * `[delivery.delivery.manage]`. Publishes `delivery.status-changed` (reason `delivery-failed`),
 * so the recipient gets the failed SMS and the marketplace its webhook. Audited.
 */
export class MarkDeliveryFailed extends UseCase<MarkFailedInput, DeliveryState, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.mark-delivery-failed',
    rule: { kind: 'permissions', allOf: [DELIVERY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MarkFailedInput,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    return changeDelivery(this.deps, market, input.deliveryId, async (delivery) => {
      const next = markFailed(delivery, input.reason, this.deps.clock.now(), settings);
      await recordAdminStep(
        this.deps,
        context,
        admin,
        delivery,
        next,
        'marked-failed',
        failureEntry(input.reason, input.note),
      );
      await this.deps.audit.record(
        context,
        markedFailedAudit.entry(delivery.id, { after: { reason: input.reason } }),
      );
      return ok(next);
    });
  }
}

/**
 * An admin sends the courier who still holds the parcel back to the door after a failed
 * attempt: the delivery is picked up again (`reattempt_started`), one attempt more, at most
 * five. Rule `[delivery.delivery.manage]`. Audited.
 */
export class StartReattempt extends UseCase<DeliveryRef, DeliveryState, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.start-reattempt',
    rule: { kind: 'permissions', allOf: [DELIVERY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    return this.step(context, admin, input, { type: 'reattempt_started' });
  }

  private step(
    context: CallContext,
    admin: Id<'Account'>,
    input: DeliveryRef,
    event: DeliveryEventInput,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    return changeDelivery(this.deps, market, input.deliveryId, async (delivery) => {
      const next = applyDeliveryEvent(delivery, event, this.deps.clock.now(), settings);
      await recordAdminStep(
        this.deps,
        context,
        admin,
        delivery,
        next,
        'reattempt-started',
        String(next.attempt),
      );
      await this.deps.audit.record(
        context,
        reattemptStartedAudit.entry(delivery.id, { after: { attempt: next.attempt } }),
      );
      return ok(next);
    });
  }
}

/**
 * An admin starts the return of a failed delivery to the merchant (the seller's pickup): the
 * courier is told by the app and reports `returned` at the seller. Rule
 * `[delivery.delivery.manage]`. Audited.
 */
export class StartReturn extends UseCase<DeliveryRef, DeliveryState, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.start-return',
    rule: { kind: 'permissions', allOf: [DELIVERY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    return changeDelivery(this.deps, market, input.deliveryId, async (delivery) => {
      const next = applyDeliveryEvent(
        delivery,
        { type: 'return_started' },
        this.deps.clock.now(),
        settings,
      );
      await recordAdminStep(this.deps, context, admin, delivery, next, 'return-started', undefined);
      await this.deps.audit.record(
        context,
        returnStartedAudit.entry(delivery.id, { after: { attempt: next.attempt } }),
      );
      return ok(next);
    });
  }
}

export interface BookAgainInput extends DeliveryRef {
  /** A window for the copy, which is then scheduled; without one it is on demand. */
  readonly window?: DeliveryWindow;
}

/** How many `-R<n>` references "book again" tries before it gives up. */
const MAX_REBOOKINGS = 20;

/**
 * An admin books a copy of a delivery for the same merchant (the marketplace): the same stops,
 * parcel and vehicle, priced again now, on demand or in a new window. Its reference is the
 * original's with `-R<n>`. Rule `[delivery.delivery.manage]`. The copy publishes
 * `delivery.booked` like any booking; the original's timeline names the copy's number. Audited.
 */
export class BookDeliveryAgain extends UseCase<BookAgainInput, DeliveryState, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.book-delivery-again',
    rule: { kind: 'permissions', allOf: [DELIVERY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BookAgainInput,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const admin = adminOf(context);
    if (admin === null) return err(ACCESS_DENIED);
    const { market } = context;
    const { deliveries, unitOfWork, pricing, clock, ids, outbox, activity, audit } = this.deps;
    const read = await unitOfWork.run(
      market,
      async () => {
        const found = await deliveries.findById(market, input.deliveryId);
        return found === undefined ? err(notFound(input.deliveryId)) : ok(found);
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const original = read.value;
    // A copy is for a delivery that did not reach the recipient; a live one is still under way
    // (Hassan, package 64 M3).
    if (!REBOOKABLE.has(original.status)) {
      return err({
        code: 'delivery.not-rebookable',
        message: `A ${original.status} delivery is not booked again`,
      });
    }
    const mode = input.window === undefined ? 'on_demand' : 'scheduled';
    // Pricing reads no row, so it runs before the unit, as a merchant's booking does.
    const quoted = await pricing.price(
      market,
      {
        pickup: { postcode: original.pickup.postcode, point: original.pickup.point },
        dropoff: { postcode: original.dropoff.postcode, point: original.dropoff.point },
        parcel: original.parcel,
        mode,
        ...(input.window === undefined ? {} : { window: input.window }),
        vehicle: original.quote.vehicle,
      },
      original.merchantId,
    );
    if (!quoted.ok) return quoted;
    const { quote, serviceArea } = quoted.value;
    return refusingBrokenRules(() =>
      unitOfWork.run(market, async (): Promise<Result<DeliveryState, DeliveryFailure>> => {
        // The copy keeps the recipient's language for its SMS.
        const language = await deliveries.recipientLanguageOf(market, original.id);
        for (let n = 1; n <= MAX_REBOOKINGS; n += 1) {
          const copy = createDelivery({
            id: ids.next<'Delivery'>(),
            marketId: market.marketId,
            merchantId: original.merchantId,
            externalReference: rebookedReference(original.externalReference, n),
            serviceAreaCode: serviceArea.code,
            pickup: original.pickup,
            dropoff: original.dropoff,
            parcel: original.parcel,
            mode,
            ...(input.window === undefined ? {} : { window: input.window }),
            quote,
            createdAt: clock.now(),
          });
          if (!(await deliveries.insert(market, copy, undefined, language ?? undefined))) continue;
          await outbox.append(context, [bookedEvent(copy)]);
          const stored = (await deliveries.findById(market, copy.id)) ?? copy;
          await activity.insert(
            market,
            activityEntry(
              this.deps,
              original.id,
              admin,
              'booked-again',
              clock.now(),
              stored.number === undefined ? copy.id : String(stored.number),
            ),
          );
          await audit.record(
            context,
            bookedAgainAudit.entry(original.id, { after: { newDeliveryId: copy.id } }),
          );
          return ok(stored);
        }
        return err({
          code: 'delivery.rebooked-too-often',
          message: 'This delivery was booked again too many times',
        });
      }),
    );
  }
}

export interface RequestCreditInput extends DeliveryRef {
  readonly share: CreditShare;
  readonly note?: string;
}

export interface CreditRequest {
  readonly requestId: Id<'CreditRequest'>;
  readonly amount: bigint;
  readonly currency: string;
}

/**
 * An admin asks for a credit note on a delivery's fee: the full fee, half of it, or the
 * cold-chain fee. Rule `[delivery.credit.request]`. Publishes `delivery.credit-requested.v1`
 * for settlement with the merchant (package 67) and writes the delivery's timeline. Audited.
 */
export class RequestDeliveryCredit extends UseCase<
  RequestCreditInput,
  CreditRequest,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.request-delivery-credit',
    rule: { kind: 'permissions', allOf: [CREDIT_REQUEST.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOperationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: RequestCreditInput,
  ): Promise<Result<CreditRequest, DeliveryFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { ids, clock, outbox, activity, audit } = this.deps;
    return changeDelivery(this.deps, market, input.deliveryId, async (delivery) => {
      assertCreditBillable(delivery, this.deps.markets.get(market.marketId));
      assertCreditShare(delivery, input.share);
      // One credit request per delivery, so repeats never ask back more than the fee (Hassan,
      // package 64 M2). A request above the Market's ceiling is refused (package 67); billing
      // settles it and never credits more than the fee.
      const timeline = await activity.listFor(market, delivery.id, MAX_TIMELINE_SCAN);
      if (timeline.some((entry) => entry.kind === 'credit-requested')) {
        throw new DeliveryDomainError(
          'credit.already-requested',
          'A credit note was already requested for this delivery',
        );
      }
      const amount = creditAmount(delivery, input.share);
      assertCreditCeiling(amount, this.deps.markets.get(market.marketId));
      const requestId = ids.next<'CreditRequest'>();
      const now = clock.now();
      const note = input.note?.trim();
      // The partial unique index (one credit-requested entry per delivery) settles two requests
      // that raced past the timeline read above: the loser inserts nothing, and writes nothing else.
      const inserted = await activity.insert(
        market,
        activityEntry(
          this.deps,
          delivery.id,
          admin,
          'credit-requested',
          now,
          note ? `${input.share}: ${note}` : input.share,
        ),
      );
      if (!inserted) {
        throw new DeliveryDomainError(
          'credit.already-requested',
          'A credit note was already requested for this delivery',
        );
      }
      await outbox.append(context, [
        DELIVERY_CREDIT_REQUESTED.record({
          aggregateId: requestId,
          aggregateVersion: 1,
          occurredAt: now,
          payload: {
            requestId,
            deliveryId: delivery.id,
            merchantId: delivery.merchantId as Id,
            share: input.share,
            amount: Number(amount),
            requestedBy: admin,
          },
        }),
      ]);
      await audit.record(
        context,
        creditRequestedAudit.entry(delivery.id, {
          after: { share: input.share, amount: Number(amount) },
        }),
      );
      return ok({ requestId, amount, currency: delivery.quote.total.currency });
    });
  }
}

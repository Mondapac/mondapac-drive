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
  ASSIGNMENT_REPORT,
  ASSIGNMENT_VIEW,
  BOOKING_CREATE,
  BOOKING_VIEW,
  DELIVERY_MANAGE,
  DELIVERY_VIEW,
} from '../../contracts/permissions';
import { custodyOverriddenAudit } from '../../domain/audit-actions';
import {
  checkCodes,
  custodyPointOf,
  readsOf,
  reasonOf,
  scanCap,
  scanGuard,
  scannedCodes,
  type CustodyEntry,
  type ScanGuard,
  type ScanRead,
} from '../../domain/custody';
import type { DeliveryState } from '../../domain/delivery';
import { isFinal, type DeliveryStatus } from '../../domain/delivery-status';
import { labelsFor, legacyLabels, type ParcelLabel } from '../../domain/parcel-labels';
import {
  NO_SCANNING,
  scanPolicyFor,
  type LabelFormat,
  type ScanPolicy,
  type ScanStage,
} from '../../domain/parcel-scanning';
import {
  ACCESS_DENIED,
  courierOf,
  merchantOf,
  notFound,
  type DeliveryAccessDependencies,
} from '../deliveries';
import { refusingBrokenRules, type DeliveryFailure } from '../failure';
import type { ParcelCustodyRepository } from '../ports';
import type { DeliveryRef } from './merchant-deliveries.use-case';

// Parcel scanning and the chain of custody (package 93).

export interface CustodyDependencies extends DeliveryAccessDependencies {
  readonly custody: ParcelCustodyRepository;
  readonly ids: IdGenerator;
  readonly audit: AuditWriter;
}

/** The statuses in which the courier scans at each stage. */
const STAGE_STATUSES: Readonly<Record<ScanStage, readonly DeliveryStatus[]>> = {
  pickup: ['ASSIGNED', 'AT_PICKUP'],
  dropoff: ['PICKED_UP', 'AT_DROPOFF'],
};

/** The delivery's parcels: as booked, or one Drive-labelled parcel for an older delivery. */
export async function labelsOfDelivery(
  custody: ParcelCustodyRepository,
  market: MarketContext,
  deliveryId: Id<'Delivery'>,
): Promise<ParcelLabel[]> {
  const labels = await custody.labelsOf(market, deliveryId);
  return labels.length > 0 ? labels : legacyLabels(deliveryId);
}

export function policyOf(
  deps: Pick<DeliveryAccessDependencies, 'markets'>,
  delivery: DeliveryState,
): ScanPolicy {
  const scanning = deps.markets.get(delivery.marketId).scanning ?? NO_SCANNING;
  return scanPolicyFor(scanning, delivery);
}

export interface Guards {
  readonly pickup: ScanGuard;
  readonly dropoff: ScanGuard;
}

/** Both stages' entries of the attempt, read whole (never a capped log; Hassan M1). */
async function stagesOf(
  custody: ParcelCustodyRepository,
  market: MarketContext,
  delivery: DeliveryState,
): Promise<Record<ScanStage, CustodyEntry[]>> {
  return {
    pickup: await custody.stageEntries(market, delivery.id, 'pickup', delivery.attempt),
    dropoff: await custody.stageEntries(market, delivery.id, 'dropoff', delivery.attempt),
  };
}

function guardsOf(
  policy: ScanPolicy,
  labels: readonly ParcelLabel[],
  stages: Record<ScanStage, readonly CustodyEntry[]>,
  attempt: number,
): Guards {
  return {
    pickup: scanGuard('pickup', policy.pickup, labels, stages.pickup, attempt),
    dropoff: scanGuard('dropoff', policy.dropoff, labels, stages.dropoff, attempt),
  };
}

/**
 * Whether the courier's `picked_up` or `delivered` may be recorded now, inside the caller's
 * unit: a refusal names `parcel.scan-required` or `parcel.wrong-parcel`. Other events pass.
 */
export async function scanRefusal(
  deps: Pick<DeliveryAccessDependencies, 'markets'> & { readonly custody: ParcelCustodyRepository },
  market: MarketContext,
  delivery: DeliveryState,
  type: string,
): Promise<DeliveryFailure | undefined> {
  const stage: ScanStage | undefined =
    type === 'picked_up' ? 'pickup' : type === 'delivered' ? 'dropoff' : undefined;
  if (stage === undefined) return undefined;
  const policy = policyOf(deps, delivery);
  if (policy[stage] === 'off') return undefined;
  const labels = await labelsOfDelivery(deps.custody, market, delivery.id);
  const entries = await deps.custody.stageEntries(market, delivery.id, stage, delivery.attempt);
  const guard = scanGuard(stage, policy[stage], labels, entries, delivery.attempt);
  if (guard.state === 'ok') return undefined;
  return guard.code === 'parcel.wrong-parcel'
    ? {
        code: guard.code,
        message: 'The last parcel scanned here belongs to another delivery; scan the right one',
      }
    : {
        code: guard.code,
        message: `Scan every parcel first; missing: ${guard.missing.join(', ')}`,
      };
}

export interface CourierParcels {
  readonly policy: ScanPolicy;
  readonly parcels: readonly (ParcelLabel & {
    readonly pickedUp: boolean;
    readonly droppedOff: boolean;
  })[];
  readonly guards: Guards;
}

/**
 * The parcels of the courier's own active job, what was scanned, and whether pickup and
 * delivery may be confirmed. Rule `permissions [delivery.assignment.view]`.
 */
export class ViewAssignmentParcels extends UseCase<DeliveryRef, CourierParcels, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-assignment-parcels',
    rule: { kind: 'permissions', allOf: [ASSIGNMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustodyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<CourierParcels, DeliveryFailure>> {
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
        const policy = policyOf(this.deps, delivery);
        const labels = await labelsOfDelivery(this.deps.custody, market, delivery.id);
        const stages = await stagesOf(this.deps.custody, market, delivery);
        const pickedUp = scannedCodes(stages.pickup, 'pickup', delivery.attempt);
        const droppedOff = scannedCodes(stages.dropoff, 'dropoff', delivery.attempt);
        return ok({
          policy,
          parcels: labels.map((label) => ({
            ...label,
            pickedUp: pickedUp.has(label.code),
            droppedOff: droppedOff.has(label.code),
          })),
          guards: guardsOf(policy, labels, stages, delivery.attempt),
        });
      },
      { readOnly: true },
    );
  }
}

export interface ScanInput extends DeliveryRef {
  readonly stage: ScanStage;
  readonly scans: readonly ScanRead[];
  readonly point?: { readonly lat: number; readonly lng: number };
}

export interface ScanResult {
  readonly matched: readonly string[];
  readonly missing: readonly string[];
  readonly extra: readonly { readonly code: string; readonly otherDeliveryNumber?: number }[];
  readonly complete: boolean;
}

/**
 * The courier scans parcels of its own job at pickup or at the drop-off. Every read is logged
 * (scanned, or wrong_parcel for a code not on this delivery), with the method, the reason of a
 * typed-in code and the courier's position. Answers what matched, what is missing (all scans of
 * this stage so far) and the codes that are not this delivery's, with the number of the
 * courier's other job a code belongs to. Rule `permissions [delivery.assignment.report]`.
 */
export class RecordParcelScans extends UseCase<ScanInput, ScanResult, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.record-parcel-scans',
    rule: { kind: 'permissions', allOf: [ASSIGNMENT_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustodyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ScanInput,
  ): Promise<Result<ScanResult, DeliveryFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async (): Promise<Result<ScanResult, DeliveryFailure>> => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (
          delivery === undefined ||
          delivery.courierId !== courierId ||
          isFinal(delivery.status)
        ) {
          return err(notFound(input.deliveryId));
        }
        if (!STAGE_STATUSES[input.stage].includes(delivery.status)) {
          return err({
            code: 'parcel.wrong-stage',
            message: `Parcels are not scanned at ${input.stage} while the delivery is ${delivery.status}`,
          });
        }
        const policy = policyOf(this.deps, delivery);
        const reads = readsOf(input.scans, policy.allowManualEntry);
        const labels = await labelsOfDelivery(this.deps.custody, market, delivery.id);
        const before = await this.deps.custody.stageEntries(
          market,
          delivery.id,
          input.stage,
          delivery.attempt,
        );
        const { maxParcels } = this.deps.markets.get(market.marketId).scanning ?? NO_SCANNING;
        if (before.length + reads.length > scanCap(Math.max(maxParcels, labels.length))) {
          return err({
            code: 'parcel.too-many-scans',
            message: 'Too many scans at this stop; call the dispatcher',
          });
        }
        const now = this.deps.clock.now();
        const point = custodyPointOf(input.point);
        const byCode = new Map(labels.map((label) => [label.code, label]));
        const extra: { code: string; otherDeliveryNumber?: number }[] = [];
        const entries: CustodyEntry[] = [];
        for (const read of reads) {
          // A code also on another of the courier's jobs is not this delivery's for sure (two
          // merchants may print the same barcode): logged as a wrong parcel (Hassan M2).
          const other = await this.deps.custody.otherDeliveryWith(
            market,
            courierId,
            read.code,
            delivery.id,
          );
          const label = other === undefined ? byCode.get(read.code) : undefined;
          if (label === undefined) {
            extra.push(
              other === undefined
                ? { code: read.code }
                : { code: read.code, otherDeliveryNumber: other },
            );
          }
          entries.push({
            id: this.deps.ids.next<'CustodyEvent'>(),
            deliveryId: delivery.id,
            attempt: delivery.attempt,
            step: label === undefined ? 'wrong_parcel' : 'scanned',
            stage: input.stage,
            code: read.code,
            parcelSeq: label?.seq ?? null,
            method: read.method,
            reason: read.reason,
            actor: { kind: 'courier', id: courierId },
            point,
            at: now,
          });
        }
        await this.deps.custody.append(market, entries);
        const check = checkCodes(
          labels,
          scannedCodes([...before, ...entries], input.stage, delivery.attempt),
        );
        return ok({
          matched: check.matched.map((label) => label.code),
          missing: check.missing.map((label) => label.code),
          extra,
          complete: check.missing.length === 0 && extra.length === 0,
        });
      }),
    );
  }
}

export interface CustodyLogEntry {
  readonly id: string;
  readonly at: Temporal.Instant;
  readonly step:
    CustodyEntry['step'] | 'handed_to_courier' | 'handed_to_recipient' | 'returned_to_sender';
  readonly stage: ScanStage | null;
  readonly code: string | null;
  readonly parcelSeq: number | null;
  readonly method: CustodyEntry['method'];
  readonly reason: string | null;
  readonly actor: CustodyEntry['actor'];
  readonly point: CustodyEntry['point'];
  readonly attempt: number;
}

export interface CustodyView {
  readonly policy: ScanPolicy;
  readonly labelFormat: LabelFormat;
  readonly parcels: readonly ParcelLabel[];
  readonly guards: Guards;
  readonly entries: readonly CustodyLogEntry[];
}

const HANDOVERS: Readonly<Record<string, CustodyLogEntry['step'] | undefined>> = {
  picked_up: 'handed_to_courier',
  delivered: 'handed_to_recipient',
  returned: 'returned_to_sender',
};

async function custodyView(
  deps: CustodyDependencies,
  market: MarketContext,
  delivery: DeliveryState,
): Promise<CustodyView> {
  const policy = policyOf(deps, delivery);
  const labels = await labelsOfDelivery(deps.custody, market, delivery.id);
  const entries = await deps.custody.entriesOf(market, delivery.id);
  let attempt = 1;
  const handovers: CustodyLogEntry[] = [];
  delivery.history.forEach((entry, index) => {
    if (entry.type === 'reattempt_started') attempt += 1;
    const step = HANDOVERS[entry.type];
    if (step === undefined) return;
    handovers.push({
      id: `${delivery.id}:${index + 1}`,
      at: entry.at,
      step,
      stage: null,
      code: null,
      parcelSeq: null,
      method: null,
      reason: null,
      actor: { kind: 'courier', id: entry.courierId ?? delivery.courierId ?? '' },
      point: null,
      attempt,
    });
  });
  const log: CustodyLogEntry[] = [...entries, ...handovers].sort(
    (a, b) => a.at.epochMilliseconds - b.at.epochMilliseconds,
  );
  return {
    policy,
    labelFormat: (deps.markets.get(delivery.marketId).scanning ?? NO_SCANNING).labelFormat,
    parcels: labels,
    guards: guardsOf(
      policy,
      labels,
      await stagesOf(deps.custody, market, delivery),
      delivery.attempt,
    ),
    entries: log,
  };
}

/**
 * A delivery's parcels, scan rules, guards and custody log for the panel. Rule `permissions
 * [delivery.delivery.view]`.
 */
export class ViewCustody extends UseCase<DeliveryRef, CustodyView, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-custody',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustodyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<CustodyView, DeliveryFailure>> {
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined) return err(notFound(input.deliveryId));
        return ok(await custodyView(this.deps, market, delivery));
      },
      { readOnly: true },
    );
  }
}

export interface OverrideInput extends DeliveryRef {
  readonly stage: ScanStage;
  readonly reason: string;
}

/**
 * A dispatcher lifts a blocked scan guard of a stage (a parcel will not scan, the wrong one was
 * scanned and sorted out by phone): the step may then be recorded without the scans. Only while
 * the guard is blocked; logged with the reason, and audited. Rule `permissions
 * [delivery.delivery.manage]`.
 */
export class OverrideScanGuard extends UseCase<OverrideInput, CustodyView, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.override-scan-guard',
    rule: { kind: 'permissions', allOf: [DELIVERY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustodyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OverrideInput,
  ): Promise<Result<CustodyView, DeliveryFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') return err(ACCESS_DENIED);
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async (): Promise<Result<CustodyView, DeliveryFailure>> => {
        const reason = reasonOf(input.reason);
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined) return err(notFound(input.deliveryId));
        const view = await custodyView(this.deps, market, delivery);
        const guard = view.guards[input.stage];
        if (guard.state === 'ok' || isFinal(delivery.status)) {
          return err({
            code: 'parcel.override-not-needed',
            message: `Nothing blocks the ${input.stage} step`,
          });
        }
        await this.deps.custody.append(market, [
          {
            id: this.deps.ids.next<'CustodyEvent'>(),
            deliveryId: delivery.id,
            attempt: delivery.attempt,
            step: 'override',
            stage: input.stage,
            code: null,
            parcelSeq: null,
            method: null,
            reason,
            actor: { kind: 'admin', id: actor.accountId },
            point: null,
            at: this.deps.clock.now(),
          },
        ]);
        await this.deps.audit.record(
          context,
          custodyOverriddenAudit.entry(delivery.id, {
            after: { stage: input.stage, guard: guard.code, missing: guard.missing.length },
          }),
        );
        return ok(await custodyView(this.deps, market, delivery));
      }),
    );
  }
}

/** What a parcel label shows: no name, phone or street, only the drop-off area. */
export interface LabelSheet {
  readonly format: LabelFormat;
  readonly deliveryNumber?: number;
  /** The booking's `displayReference`, else its `externalReference` (as the recipient sees it). */
  readonly reference: string;
  readonly dropoffArea: string;
  readonly parcels: readonly ParcelLabel[];
}

async function labelSheet(
  deps: CustodyDependencies,
  market: MarketContext,
  delivery: DeliveryState,
): Promise<LabelSheet> {
  return {
    format: (deps.markets.get(delivery.marketId).scanning ?? NO_SCANNING).labelFormat,
    ...(delivery.number === undefined ? {} : { deliveryNumber: delivery.number }),
    reference: delivery.displayReference ?? delivery.externalReference,
    dropoffArea: [delivery.dropoff.suburb, delivery.dropoff.postcode].filter(Boolean).join(' '),
    parcels: await labelsOfDelivery(deps.custody, market, delivery.id),
  };
}

/** The parcel labels of any delivery, for the panel. Rule `permissions [delivery.delivery.view]`. */
export class ViewParcelLabels extends UseCase<DeliveryRef, LabelSheet, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-parcel-labels',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustodyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<LabelSheet, DeliveryFailure>> {
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined) return err(notFound(input.deliveryId));
        return ok(await labelSheet(this.deps, market, delivery));
      },
      { readOnly: true },
    );
  }
}

/**
 * The parcel labels of the merchant's own booking, to print. Rule `permissions
 * [delivery.booking.view]`; another merchant's delivery answers `delivery.not-found`.
 */
export class ViewBookingLabels extends UseCase<DeliveryRef, LabelSheet, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-booking-labels',
    rule: { kind: 'permissions', allOf: [BOOKING_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustodyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<LabelSheet, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined || delivery.merchantId !== merchantId) {
          return err(notFound(input.deliveryId));
        }
        return ok(await labelSheet(this.deps, market, delivery));
      },
      { readOnly: true },
    );
  }
}

/** The statuses in which the merchant may still change a delivery's parcels. */
export const PARCELS_OPEN_STATUSES: readonly DeliveryStatus[] = Object.freeze([
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
]);

export interface SetParcelsInput {
  readonly deliveryId: Id<'Delivery'>;
  /** The parcels as packed, each with the merchant's barcode or none (1 to maxParcels). */
  readonly parcels: readonly { readonly barcode?: string }[];
}

/** A delivery's parcels after the merchant set them. */
export interface ParcelsSet {
  readonly deliveryId: Id<'Delivery'>;
  readonly parcels: readonly ParcelLabel[];
  /** False when the list was the same as stored: nothing was written. */
  readonly changed: boolean;
}

const TOO_MANY_CHANGES: DeliveryFailure = Object.freeze({
  code: 'parcel.too-many-changes',
  message: "This delivery's parcels have been changed as often as the Market allows",
});

const PARCELS_LOCKED: DeliveryFailure = Object.freeze({
  code: 'parcel.locked',
  message: 'The parcels can no longer change: the courier has scanned them or picked them up',
});

function sameLabels(a: readonly ParcelLabel[], b: readonly ParcelLabel[]): boolean {
  return (
    a.length === b.length &&
    a.every((label, i) => label.code === b[i]!.code && label.source === b[i]!.source)
  );
}

/**
 * The merchant sets a booked delivery's parcels once they are packed (a scheduled order is
 * booked before the seller knows how many boxes it takes): the same rules as at booking, and
 * the list replaces the booked one. Parcel i keeps its Drive code, so a label already printed
 * for it stays right; only added parcels need a new label. Refused with 409 `parcel.locked`
 * after the pickup, or once the courier has scanned any parcel of the delivery (the custody
 * log then speaks of the old list), and with 409 `parcel.too-many-changes` after the Market's
 * `scanning.maxParcelChanges`. Price and vehicle do not change: the booked size and weight
 * stay the booking's. The new list is logged as `labelled` entries by the merchant. Another
 * merchant's delivery answers 404. Rule `permissions [delivery.booking.create]`, as booking.
 */
export class SetParcels extends UseCase<SetParcelsInput, ParcelsSet, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.set-parcels',
    rule: { kind: 'permissions', allOf: [BOOKING_CREATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustodyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SetParcelsInput,
  ): Promise<Result<ParcelsSet, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async (): Promise<Result<ParcelsSet, DeliveryFailure>> => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined || delivery.merchantId !== merchantId) {
          return err(notFound(input.deliveryId));
        }
        const { maxParcels, maxParcelChanges } =
          this.deps.markets.get(market.marketId).scanning ?? NO_SCANNING;
        const labels = labelsFor(delivery.id, input.parcels, maxParcels);
        const stored = await this.deps.custody.labelsOf(market, delivery.id);
        if (sameLabels(stored, labels)) {
          return ok({ deliveryId: delivery.id, parcels: stored, changed: false });
        }
        if (
          !PARCELS_OPEN_STATUSES.includes(delivery.status) ||
          (await this.deps.custody.hasScans(market, delivery.id))
        ) {
          return err(PARCELS_LOCKED);
        }
        // The booking's list is the first; each change adds one (Hassan M2: bounded log).
        const lists = await this.deps.custody.labelledLists(
          market,
          delivery.id,
          maxParcelChanges + 1,
        );
        if (lists > maxParcelChanges) return err(TOO_MANY_CHANGES);
        const at = this.deps.clock.now();
        const labelled: CustodyEntry[] = labels.map((label) => ({
          id: this.deps.ids.next<'CustodyEvent'>(),
          deliveryId: delivery.id,
          attempt: delivery.attempt,
          step: 'labelled',
          stage: null,
          code: label.code,
          parcelSeq: label.seq,
          method: null,
          reason: null,
          actor: { kind: 'merchant', id: merchantId },
          point: null,
          at,
        }));
        await this.deps.custody.replaceLabels(market, delivery.id, labels, labelled);
        return ok({ deliveryId: delivery.id, parcels: labels, changed: true });
      }),
    );
  }
}

/** Entries whose position one unit clears; units one run may use per Market. */
export const POINT_PURGE_BATCH = 1000;
export const MAX_POINT_PURGE_BATCHES = 50;

/**
 * Retention of the courier positions in the custody log (Hassan M3, package 93): clears the
 * point of every entry older than the Market's `scanning.pointRetentionDays`, in bounded
 * batches. The entry itself stays (who, when, which parcel). Rule `system`: the hourly job only.
 */
export class PurgeCustodyPoints extends UseCase<Record<string, never>, number, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.purge-custody-points',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustodyDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<number, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const days = (this.deps.markets.get(market.marketId).scanning ?? NO_SCANNING)
      .pointRetentionDays;
    const before = this.deps.clock.now().subtract({ hours: days * 24 });
    let total = 0;
    for (let batch = 0; batch < MAX_POINT_PURGE_BATCHES; batch += 1) {
      const done = await this.deps.unitOfWork.run(market, async () =>
        ok(await this.deps.custody.clearPointsBefore(market, before, POINT_PURGE_BATCH)),
      );
      if (!done.ok) break;
      total += done.value;
      if (done.value < POINT_PURGE_BATCH) break;
    }
    return ok(total);
  }
}

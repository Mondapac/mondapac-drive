import { Logger } from '@nestjs/common';
import {
  err,
  geoPoint,
  ok,
  type CallContext,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOP_NOTE, STOP_VIEW } from '../../contracts/permissions';
import { stopConfidence } from '../../domain/confidence';
import { undoUntil } from '../../domain/arrival';
import { accessCodeRevealedAudit, placeChangedAudit } from '../../domain/audit-actions';
import { metresBetween } from '../../domain/distance';
import { MAX_POSITION_AGE_SECONDS } from '../../domain/geofence';
import { referencePoint } from '../../domain/pin';
import {
  cleanText,
  isCurrentStop,
  MAX_ACCESS_CODE,
  type Place,
  type PlaceNote,
  type StopKind,
} from '../../domain/place';
import type { PlacesSettings } from '../../domain/settings';
import {
  ACCESS_DENIED,
  CODES_DISABLED,
  DELIVERY_NOT_FOUND,
  NOT_CURRENT_STOP,
  NOTE_LIMIT,
  NOTES_DISABLED,
  NOTHING_TO_UNDO,
  PIN_DISABLED,
  PIN_INACCURATE,
  PIN_POSITION_MISMATCH,
  PIN_TOO_FAR,
  POSITION_UNKNOWN,
  TEXT_INVALID,
  UNDO_EXPIRED,
  type PlacesFailure,
} from '../failure';
import type { AccessCodes, CourierTracking, JobStops } from '../ports';
import {
  courierOf,
  pinInUse,
  placeForStop,
  placeOfStop,
  withSample,
  type PlacesDependencies,
} from '../places';

// What a courier reads and tells about a stop of their own running delivery (package 94). Every
// use case first reads the delivery as the calling courier: another courier's delivery, or one
// that ended, answers `delivery.not-found`, so a gate code is read only while the job runs.
// Nothing here is logged but ids.

/** The most notes a courier is shown. */
const NOTES_SHOWN = 20;

export interface StopInput {
  readonly deliveryId: Id<'Delivery'>;
  readonly stop: StopKind;
}

export interface CourierStopView {
  readonly stop: StopKind;
  readonly place: {
    readonly id: string;
    readonly building: string | null;
    readonly entrance: string | null;
    readonly parking: string | null;
    /** The code itself is only answered by the reveal action. */
    readonly hasAccessCode: boolean;
    readonly pin: { readonly lat: number; readonly lng: number; readonly source: string } | null;
    readonly notes: readonly {
      readonly id: string;
      readonly body: string;
      readonly createdAt: string;
      readonly mine: boolean;
    }[];
  } | null;
  readonly lowConfidence: boolean;
  readonly notesEnabled: boolean;
  readonly accessCodesEnabled: boolean;
  readonly maxNoteLength: number;
  readonly autoArrival: {
    readonly mode: 'off' | 'shadow' | 'on';
    readonly arrivedAt: string | null;
    readonly undoUntil: string | null;
  };
}

export interface CourierStopDependencies extends PlacesDependencies {
  readonly codes: AccessCodes;
  readonly tracking: CourierTracking;
  readonly audit: AuditWriter;
}

type Outcome = Promise<Result<CourierStopView, PlacesFailure>>;

const ARRIVED_STATUS: Record<StopKind, string> = { pickup: 'AT_PICKUP', dropoff: 'AT_DROPOFF' };

async function compose(
  deps: CourierStopDependencies,
  context: CallContext,
  courierId: string,
  input: StopInput,
  job: JobStops,
): Outcome {
  const { market } = context;
  const settings = deps.settings.get(market.marketId);
  const stop = job[input.stop];
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const place = await placeOfStop(deps, market, stop);
      const notes: PlaceNote[] =
        place === undefined || !settings.notes.enabled
          ? []
          : await deps.places.notesOf(market, place.id, {
              includeHidden: false,
              since: now.subtract({ hours: settings.notes.retentionDays * 24 }),
              limit: NOTES_SHOWN,
            });
      return ok({ place, notes });
    },
    { readOnly: true },
  );
  if (!read.ok) return err(ACCESS_DENIED);
  const { place, notes } = read.value;
  const pin = pinInUse(place, settings);
  const hasAccessCode =
    settings.notes.enabled &&
    settings.notes.accessCodes &&
    (place?.accessCodeSealed ?? null) !== null;
  const entrance = settings.notes.enabled ? (place?.entrance ?? null) : null;
  const parking = settings.notes.enabled ? (place?.parking ?? null) : null;
  const building = place?.building ?? null;
  const known =
    place !== undefined &&
    (hasAccessCode || [entrance, parking, building, pin].some((value) => value !== null));
  const arrival = job.arrivals[input.stop];
  const until =
    arrival?.automatic === true && job.status === ARRIVED_STATUS[input.stop]
      ? undoUntil(arrival.at, settings.autoArrival.undoSeconds, now)
      : null;
  return ok({
    stop: input.stop,
    place:
      place !== undefined && (known || notes.length > 0)
        ? {
            id: place.id,
            building,
            entrance,
            parking,
            hasAccessCode,
            pin:
              pin === null ? null : { lat: pin.point.lat, lng: pin.point.lng, source: pin.source },
            notes: notes.map((note) => ({
              id: note.id,
              body: note.body,
              createdAt: note.createdAt.toString(),
              mine: note.authorAccountId === courierId,
            })),
          }
        : null,
    lowConfidence: stopConfidence(
      stop.geocodePrecision,
      stop.point,
      pin?.point ?? null,
      settings.lowConfidence,
    ).lowConfidence,
    notesEnabled: settings.notes.enabled,
    accessCodesEnabled: settings.notes.enabled && settings.notes.accessCodes,
    maxNoteLength: settings.notes.maxLength,
    autoArrival: {
      mode: settings.autoArrival.mode,
      arrivedAt: until === null ? null : arrival!.at.toString(),
      undoUntil: until === null ? null : until.toString(),
    },
  });
}

/** The courier's own running delivery, or the refusal. */
async function ownJob(
  deps: CourierStopDependencies,
  context: CallContext,
  deliveryId: Id<'Delivery'>,
): Promise<Result<{ courierId: string; job: JobStops }, PlacesFailure>> {
  const courierId = courierOf(context);
  if (courierId === null) return err(ACCESS_DENIED);
  const job = await deps.deliveries.assignment(context, deliveryId);
  if (job === undefined || job.courierId !== courierId) return err(DELIVERY_NOT_FOUND);
  return ok({ courierId, job });
}

/** What is known about a stop. Rule `permissions [places.stop.view]`. */
export class ViewStopPlace extends UseCase<StopInput, CourierStopView, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.view-stop',
    rule: { kind: 'permissions', allOf: [STOP_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierStopDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: StopInput): Outcome {
    const own = await ownJob(this.deps, context, input.deliveryId);
    if (!own.ok) return own;
    return compose(this.deps, context, own.value.courierId, input, own.value.job);
  }
}

export interface RevealedCode {
  readonly accessCode: string | null;
}

/**
 * The gate code of the stop the courier is going to, or is at. Rule `permissions
 * [places.stop.view]`. Every code answered is audited first (who, which place, which delivery).
 */
export class RevealAccessCode extends UseCase<StopInput, RevealedCode, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.reveal-access-code',
    rule: { kind: 'permissions', allOf: [STOP_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierStopDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StopInput,
  ): Promise<Result<RevealedCode, PlacesFailure>> {
    const own = await ownJob(this.deps, context, input.deliveryId);
    if (!own.ok) return own;
    const { job } = own.value;
    if (!isCurrentStop(job.status, input.stop)) return err(NOT_CURRENT_STOP);
    const { market } = context;
    const { notes } = this.deps.settings.get(market.marketId);
    if (!notes.enabled || !notes.accessCodes) return ok({ accessCode: null });
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await placeOfStop(this.deps, market, job[input.stop])),
      { readOnly: true },
    );
    if (!read.ok) return err(ACCESS_DENIED);
    const place = read.value;
    if (place === undefined || place.accessCodeSealed === null) return ok({ accessCode: null });
    const accessCode = await this.deps.codes.open(market, place.id, place.accessCodeSealed);
    if (accessCode === null) return ok({ accessCode: null });
    const audited = await this.deps.unitOfWork.run(market, async () => {
      await this.deps.audit.record(
        context,
        accessCodeRevealedAudit.entry(place.id, {
          after: { deliveryId: input.deliveryId, stop: input.stop },
        }),
      );
      return ok(undefined);
    });
    if (!audited.ok) return err(ACCESS_DENIED);
    return ok({ accessCode });
  }
}

export interface AddStopNoteInput extends StopInput {
  readonly body?: string;
  readonly entrance?: string | null;
  readonly parking?: string | null;
  readonly accessCode?: string | null;
}

/** A field as it will be stored: undefined keeps it, null clears it. */
function field(
  value: string | null | undefined,
  max: number,
): { readonly ok: boolean; readonly value: string | null | undefined } {
  if (value === undefined || value === null) return { ok: true, value };
  const text = cleanText(value, max);
  return { ok: text !== undefined, value: text };
}

function checked(input: AddStopNoteInput, settings: PlacesSettings) {
  const max = settings.notes.maxLength;
  const body = field(input.body, max);
  const entrance = field(input.entrance, max);
  const parking = field(input.parking, max);
  const accessCode = field(input.accessCode, MAX_ACCESS_CODE);
  const fine = [body, entrance, parking, accessCode].every((item) => item.ok);
  if (!fine || accessCode.value?.includes('\n')) return undefined;
  return {
    body: body.value ?? null,
    entrance: entrance.value,
    parking: parking.value,
    accessCode: accessCode.value,
  };
}

/** A note, the entrance, the parking or the gate code. Rule `permissions [places.stop.note]`. */
export class AddStopNote extends UseCase<AddStopNoteInput, CourierStopView, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.add-stop-note',
    rule: { kind: 'permissions', allOf: [STOP_NOTE.key] },
  };

  readonly #logger = new Logger('AddStopNote');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierStopDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: AddStopNoteInput): Outcome {
    const own = await ownJob(this.deps, context, input.deliveryId);
    if (!own.ok) return own;
    const { courierId, job } = own.value;
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    if (!settings.notes.enabled) return err(NOTES_DISABLED);
    const fields = checked(input, settings);
    if (fields === undefined) return err(TEXT_INVALID);
    if (typeof fields.accessCode === 'string' && !settings.notes.accessCodes) {
      return err(CODES_DISABLED);
    }
    const stop = job[input.stop];
    const saved = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<string, PlacesFailure>> => {
        const { places, ids } = this.deps;
        const place = await placeForStop(this.deps, market, stop);
        const now = this.deps.clock.now();
        // The place's version check below makes two writes of one place run one after the other,
        // so the count cannot be passed by concurrent requests.
        if (
          fields.body !== null &&
          (await places.countNotesBy(market, place.id, courierId, now.subtract({ hours: 24 }))) >=
            settings.notes.maxPerCourierPerDay
        ) {
          return err(NOTE_LIMIT);
        }
        const sealed =
          typeof fields.accessCode === 'string'
            ? await this.deps.codes.seal(market, place.id, place.hasDataKey, fields.accessCode)
            : fields.accessCode;
        const changed = {
          entrance: fields.entrance !== undefined && fields.entrance !== place.entrance,
          parking: fields.parking !== undefined && fields.parking !== place.parking,
          accessCodeSet: typeof sealed === 'string',
          accessCodeCleared: sealed === null && place.accessCodeSealed !== null,
        };
        const anyChanged = Object.values(changed).some(Boolean);
        if (anyChanged) {
          await places.addRevision(market, {
            id: ids.next<'PlaceRevision'>(),
            placeId: place.id,
            version: place.version,
            entrance: place.entrance,
            parking: place.parking,
            accessCodeSealed: place.accessCodeSealed,
            changedBy: courierId,
            changedAt: now,
          });
        }
        await places.save(market, {
          ...place,
          ...(fields.entrance === undefined ? {} : { entrance: fields.entrance }),
          ...(fields.parking === undefined ? {} : { parking: fields.parking }),
          ...(sealed === undefined ? {} : { accessCodeSealed: sealed }),
          hasDataKey: place.hasDataKey || typeof sealed === 'string',
          updatedAt: now,
          version: place.version + 1,
        });
        if (fields.body !== null) {
          await places.addNote(market, {
            id: ids.next<'PlaceNote'>(),
            placeId: place.id,
            body: fields.body,
            authorAccountId: courierId,
            createdAt: now,
            hiddenAt: null,
          });
          await places.trimNotes(market, place.id, settings.notes.maxPerPlace);
        }
        if (anyChanged) {
          await this.deps.audit.record(
            context,
            placeChangedAudit.entry(place.id, {
              after: { deliveryId: input.deliveryId, ...changed },
            }),
          );
        }
        return ok(place.id);
      },
    );
    if (!saved.ok) return err(saved.error);
    this.#logger.log({
      msg: 'places.stop-note.saved',
      placeId: saved.value,
      deliveryId: input.deliveryId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return compose(this.deps, context, courierId, input, job);
  }
}

export interface CorrectStopPinInput extends StopInput {
  /** Optional: where the app thinks it is; refused when far from the reported position. */
  readonly lat?: number;
  readonly lng?: number;
}

/**
 * "The pin is wrong, I am at the right spot." Rule `permissions [places.stop.note]`. The point is
 * the courier's own live position as tracking holds it, never the request's: fresh, accurate,
 * at the stop they are going to and within `maxShiftMetres` of the address.
 */
export class CorrectStopPin extends UseCase<CorrectStopPinInput, CourierStopView, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.correct-stop-pin',
    rule: { kind: 'permissions', allOf: [STOP_NOTE.key] },
  };

  readonly #logger = new Logger('CorrectStopPin');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierStopDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: CorrectStopPinInput): Outcome {
    const own = await ownJob(this.deps, context, input.deliveryId);
    if (!own.ok) return own;
    const { courierId, job } = own.value;
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    if (!settings.learnedPin.enabled) return err(PIN_DISABLED);
    if (!isCurrentStop(job.status, input.stop)) return err(NOT_CURRENT_STOP);
    const position = await this.deps.tracking.ownPosition(context);
    const now = this.deps.clock.now();
    if (
      position === null ||
      now.epochMilliseconds - position.recordedAt.epochMilliseconds >
        MAX_POSITION_AGE_SECONDS * 1000
    ) {
      return err(POSITION_UNKNOWN);
    }
    if (position.accuracyMetres > settings.autoArrival.maxAccuracyMetres) {
      return err(PIN_INACCURATE);
    }
    if (
      input.lat !== undefined &&
      input.lng !== undefined &&
      metresBetween(geoPoint(input.lat, input.lng), position.point) >
        settings.autoArrival.radiusMetres
    ) {
      return err(PIN_POSITION_MISMATCH);
    }
    const stop = job[input.stop];
    const saved = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<string, PlacesFailure>> => {
        const known = await placeOfStop(this.deps, market, stop);
        if (
          metresBetween(position.point, referencePoint(known, stop)) >
          settings.learnedPin.maxShiftMetres
        ) {
          return err(PIN_TOO_FAR);
        }
        const place: Place = known ?? (await placeForStop(this.deps, market, stop));
        const next = await withSample(
          this.deps,
          market,
          place,
          stop,
          {
            kind: 'correction',
            point: position.point,
            authorAccountId: courierId,
            recordedAt: now,
          },
          settings,
        );
        await this.deps.places.save(market, next);
        return ok(place.id);
      },
    );
    if (!saved.ok) return err(saved.error);
    this.#logger.log({
      msg: 'places.pin.corrected',
      placeId: saved.value,
      deliveryId: input.deliveryId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return compose(this.deps, context, courierId, input, job);
  }
}

/**
 * The courier takes back an automatic arrival within `undoSeconds`. Rule `permissions
 * [places.stop.note]`; the delivery enforces its own lifecycle and ownership.
 */
export class UndoStopArrival extends UseCase<StopInput, CourierStopView, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.undo-stop-arrival',
    rule: { kind: 'permissions', allOf: [STOP_NOTE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierStopDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: StopInput): Outcome {
    const own = await ownJob(this.deps, context, input.deliveryId);
    if (!own.ok) return own;
    const { courierId, job } = own.value;
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const arrival = job.arrivals[input.stop];
    if (arrival?.automatic !== true || job.status !== ARRIVED_STATUS[input.stop]) {
      return err(NOTHING_TO_UNDO);
    }
    const now = this.deps.clock.now();
    if (undoUntil(arrival.at, settings.autoArrival.undoSeconds, now) === null) {
      return err(UNDO_EXPIRED);
    }
    const undone = await this.deps.deliveries.undoArrival(
      context,
      input.deliveryId,
      input.stop,
      settings.autoArrival.undoSeconds,
    );
    if (undone !== 'undone') return err(undone === 'expired' ? UNDO_EXPIRED : NOTHING_TO_UNDO);
    const marked = await this.deps.unitOfWork.run(market, async () => {
      const row = await this.deps.places.findArrival(
        market,
        input.deliveryId,
        input.stop,
        courierId,
      );
      if (row !== undefined) await this.deps.places.saveArrival(market, { ...row, undoneAt: now });
      await this.deps.places.deletePresence(market, input.deliveryId, input.stop);
      return ok(undefined);
    });
    if (!marked.ok) return err(ACCESS_DENIED);
    const after = await ownJob(this.deps, context, input.deliveryId);
    if (!after.ok) return after;
    return compose(this.deps, context, courierId, input, after.value.job);
  }
}

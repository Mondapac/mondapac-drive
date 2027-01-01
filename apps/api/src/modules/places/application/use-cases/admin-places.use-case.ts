import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PLACE_MANAGE, PLACE_VIEW } from '../../contracts/permissions';
import { geofenceFigures, type GeofenceFigures } from '../../domain/arrival';
import { stopConfidence, type StopConfidence } from '../../domain/confidence';
import {
  accessCodeRemovedAudit,
  noteHiddenAudit,
  pinForgottenAudit,
} from '../../domain/audit-actions';
import type { Place, StopKind } from '../../domain/place';
import { ACCESS_DENIED, DELIVERY_NOT_FOUND, PLACE_NOT_FOUND, type PlacesFailure } from '../failure';
import type { BothStops, JobStops } from '../ports';
import { isAdmin, pinInUse, placeOfStop, type PlacesDependencies } from '../places';

// The panel's view of the Market's places (package 94). A gate code is never read here: only
// whether there is one.

export interface AdminPlacesDependencies extends PlacesDependencies {
  readonly audit: AuditWriter;
}

export interface PlaceSummary {
  readonly id: string;
  readonly address: string;
  readonly postcode: string;
  readonly building: string | null;
  readonly pinSource: 'learned' | 'corrected' | null;
  readonly sampleCount: number;
  readonly noteCount: number;
  readonly hasAccessCode: boolean;
  readonly entrance: string | null;
  readonly parking: string | null;
  readonly updatedAt: string;
}

export interface PlaceDetail extends PlaceSummary {
  readonly pin: { readonly lat: number; readonly lng: number } | null;
  readonly notes: readonly {
    readonly id: string;
    readonly body: string;
    readonly createdAt: string;
    readonly hidden: boolean;
    readonly authorAccountId: string;
  }[];
  /** Who corrected the pin and when (the samples that still count). */
  readonly corrections: readonly { readonly authorAccountId: string; readonly at: string }[];
}

const MAX_NOTES = 200;
const SEARCH_TIMEOUT_MS = 2000;

const summaryOf = (place: Place, noteCount: number): PlaceSummary => ({
  id: place.id,
  address: place.address,
  postcode: place.postcode,
  building: place.building,
  pinSource: place.pin?.source ?? null,
  sampleCount: place.sampleCount,
  noteCount,
  hasAccessCode: place.accessCodeSealed !== null,
  entrance: place.entrance,
  parking: place.parking,
  updatedAt: place.updatedAt.toString(),
});

export interface ListPlacesInput {
  readonly q?: string;
  readonly cursor?: Id<'Place'>;
  readonly limit: number;
}

/** The Market's places, newest first. Rule `permissions [places.place.view]`. */
export class ListPlaces extends UseCase<
  ListPlacesInput,
  { readonly items: readonly PlaceSummary[]; readonly nextCursor: string | null },
  PlacesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'places.list',
    rule: { kind: 'permissions', allOf: [PLACE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminPlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ListPlacesInput) {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const text = input.q
      ?.toLowerCase()
      .replace(/[%_\\]/g, '')
      .trim();
    // Bounded: a search over the address text must not hold a connection (database review M3).
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const rows = await this.deps.places.list(market, {
          ...(text ? { text } : {}),
          ...(input.cursor === undefined ? {} : { before: input.cursor }),
          limit: input.limit + 1,
        });
        const page = rows.slice(0, input.limit);
        return ok({
          items: page.map((row) => summaryOf(row.place, row.noteCount)),
          nextCursor: rows.length > input.limit ? (page.at(-1)?.place.id ?? null) : null,
        });
      },
      { statementTimeoutMs: SEARCH_TIMEOUT_MS },
    );
  }
}

export interface PlaceRef {
  readonly placeId: Id<'Place'>;
}

/** One place with its pin and notes, hidden ones included. Rule `places.place.view`. */
export class ViewPlace extends UseCase<PlaceRef, PlaceDetail, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.view',
    rule: { kind: 'permissions', allOf: [PLACE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminPlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PlaceRef,
  ): Promise<Result<PlaceDetail, PlacesFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { retentionDays } = this.deps.settings.get(market.marketId).notes;
    const since = this.deps.clock.now().subtract({ hours: retentionDays * 24 });
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PlaceDetail, PlacesFailure>> => {
        const place = await this.deps.places.findById(market, input.placeId);
        if (place === undefined) return err(PLACE_NOT_FOUND);
        const notes = await this.deps.places.notesOf(market, place.id, {
          includeHidden: true,
          since,
          limit: MAX_NOTES,
        });
        const samples = await this.deps.places.samplesOf(market, place.id);
        return ok({
          corrections: samples.flatMap((sample) =>
            sample.kind === 'correction' && sample.authorAccountId !== null
              ? [{ authorAccountId: sample.authorAccountId, at: sample.recordedAt.toString() }]
              : [],
          ),
          ...summaryOf(place, notes.filter((note) => note.hiddenAt === null).length),
          pin: place.pin === null ? null : { lat: place.pin.point.lat, lng: place.pin.point.lng },
          notes: notes.map((note) => ({
            id: note.id,
            body: note.body,
            createdAt: note.createdAt.toString(),
            hidden: note.hiddenAt !== null,
            authorAccountId: note.authorAccountId,
          })),
        });
      },
      { readOnly: true },
    );
  }
}

export interface NoteRef extends PlaceRef {
  readonly noteId: Id<'PlaceNote'>;
}

/** Hides a note from couriers. Rule `places.place.manage`; audited. */
export class HidePlaceNote extends UseCase<NoteRef, null, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.hide-note',
    rule: { kind: 'permissions', allOf: [PLACE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminPlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: NoteRef,
  ): Promise<Result<null, PlacesFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(market, async (): Promise<Result<null, PlacesFailure>> => {
      const hidden = await this.deps.places.hideNote(
        market,
        input.placeId,
        input.noteId,
        this.deps.clock.now(),
      );
      if (!hidden) return err(failureNoNote);
      await this.deps.audit.record(
        context,
        noteHiddenAudit.entry(input.placeId, { after: { noteId: input.noteId } }),
      );
      return ok(null);
    });
  }
}

const failureNoNote: PlacesFailure = Object.freeze({
  code: 'places.not-found',
  message: 'No such note',
});

/** Removes the gate code. Rule `places.place.manage`; audited. */
export class RemoveAccessCode extends UseCase<PlaceRef, null, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.remove-access-code',
    rule: { kind: 'permissions', allOf: [PLACE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminPlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PlaceRef,
  ): Promise<Result<null, PlacesFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(market, async (): Promise<Result<null, PlacesFailure>> => {
      const place = await this.deps.places.findById(market, input.placeId);
      if (place === undefined) return err(PLACE_NOT_FOUND);
      await this.deps.places.clearRevisionCodes(market, place.id);
      if (place.accessCodeSealed === null) return ok(null);
      await this.deps.places.save(market, {
        ...place,
        accessCodeSealed: null,
        updatedAt: this.deps.clock.now(),
        version: place.version + 1,
      });
      await this.deps.audit.record(
        context,
        accessCodeRemovedAudit.entry(place.id, { after: { removed: true } }),
      );
      return ok(null);
    });
  }
}

/** Forgets the pin and its samples. Rule `places.place.manage`; audited. */
export class ForgetPin extends UseCase<PlaceRef, null, PlacesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'places.forget-pin',
    rule: { kind: 'permissions', allOf: [PLACE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminPlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PlaceRef,
  ): Promise<Result<null, PlacesFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(market, async (): Promise<Result<null, PlacesFailure>> => {
      const place = await this.deps.places.findById(market, input.placeId);
      if (place === undefined) return err(PLACE_NOT_FOUND);
      const samples = await this.deps.places.samplesOf(market, place.id);
      if (samples.length === 0 && place.pin === null) return ok(null);
      await this.deps.places.deleteSamples(
        market,
        samples.map((sample) => sample.id),
      );
      await this.deps.places.save(market, {
        ...place,
        pin: null,
        sampleCount: 0,
        updatedAt: this.deps.clock.now(),
        version: place.version + 1,
      });
      await this.deps.audit.record(
        context,
        pinForgottenAudit.entry(place.id, { after: { samples: samples.length } }),
      );
      return ok(null);
    });
  }
}

export interface StopCheck extends StopConfidence {
  readonly placeId: string | null;
  readonly arrivals: readonly {
    readonly mode: 'shadow' | 'on';
    readonly detectedAt: string;
    readonly manualAt: string | null;
    readonly undoneAt: string | null;
  }[];
}

export interface DeliveryChecks {
  readonly pickup: StopCheck;
  readonly dropoff: StopCheck;
}

const STOPS: readonly StopKind[] = ['pickup', 'dropoff'];

/** The confidence and place of both stops. Inside a read unit. */
async function confidenceOf(
  deps: PlacesDependencies,
  context: CallContext,
  job: JobStops,
  stop: StopKind,
) {
  const settings = deps.settings.get(context.market.marketId);
  const place = await placeOfStop(deps, context.market, job[stop]);
  const pin = pinInUse(place, settings);
  return {
    ...stopConfidence(
      job[stop].geocodePrecision,
      job[stop].point,
      pin?.point ?? null,
      settings.lowConfidence,
    ),
    placeId: place?.id ?? null,
  };
}

/** What places knows of one delivery's stops. Rule `places.place.view`. */
export class ViewDeliveryChecks extends UseCase<
  { readonly deliveryId: Id<'Delivery'> },
  DeliveryChecks,
  PlacesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'places.view-delivery-checks',
    rule: { kind: 'permissions', allOf: [PLACE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminPlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryId: Id<'Delivery'> },
  ): Promise<Result<DeliveryChecks, PlacesFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const job = await this.deps.deliveries.forAdmin(context, input.deliveryId);
    if (job === undefined) return err(DELIVERY_NOT_FOUND);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const arrivals = await this.deps.places.arrivalsOf(market, input.deliveryId);
        const check = async (stop: StopKind): Promise<StopCheck> => ({
          ...(await confidenceOf(this.deps, context, job, stop)),
          arrivals: arrivals.flatMap((row) =>
            row.stop !== stop || row.detectedAt === null || row.mode === null
              ? []
              : [
                  {
                    mode: row.mode,
                    detectedAt: row.detectedAt.toString(),
                    manualAt: row.manualAt?.toString() ?? null,
                    undoneAt: row.undoneAt?.toString() ?? null,
                  },
                ],
          ),
        });
        return ok({ pickup: await check('pickup'), dropoff: await check('dropoff') });
      },
      { readOnly: true },
    );
  }
}

/** The most ids one low-confidence question takes. */
export const MAX_LOW_CONFIDENCE_IDS = 100;

/** Which of these deliveries have a doubtful stop. Rule `places.place.view`. */
export class FindLowConfidence extends UseCase<
  { readonly ids: readonly Id<'Delivery'>[] },
  { readonly ids: readonly string[] },
  PlacesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'places.find-low-confidence',
    rule: { kind: 'permissions', allOf: [PLACE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminPlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly ids: readonly Id<'Delivery'>[] },
  ): Promise<Result<{ readonly ids: readonly string[] }, PlacesFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    if (!this.deps.settings.get(market.marketId).lowConfidence.warn) return ok({ ids: [] });
    const ids = input.ids.slice(0, MAX_LOW_CONFIDENCE_IDS);
    const jobs = await this.deps.deliveries.stopsForAdmin(context, ids);
    const keyOf = (job: BothStops, stop: StopKind) =>
      this.deps.keys.of(job[stop].address, job[stop].postcode).addressKey;
    const keys = [...jobs.values()].flatMap((job) => STOPS.map((stop) => keyOf(job, stop)));
    const settings = this.deps.settings.get(market.marketId);
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const places = new Map(
          (await this.deps.places.findByKeys(market, [...new Set(keys)])).map(
            (place) => [place.addressKey, place] as const,
          ),
        );
        const low = ids.filter((id) => {
          const job = jobs.get(id);
          return (
            job !== undefined &&
            STOPS.some(
              (stop) =>
                stopConfidence(
                  job[stop].geocodePrecision,
                  job[stop].point,
                  pinInUse(places.get(keyOf(job, stop)), settings)?.point ?? null,
                  settings.lowConfidence,
                ).lowConfidence,
            )
          );
        });
        return ok({ ids: low });
      },
      { readOnly: true },
    );
  }
}

export interface GeofenceSummary extends GeofenceFigures {
  readonly mode: 'off' | 'shadow' | 'on';
}

const SUMMARY_LIMIT = 10_000;

/** How the geofence did over the last days. Rule `places.place.view`. */
export class ViewGeofenceSummary extends UseCase<
  { readonly days: number },
  GeofenceSummary,
  PlacesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'places.view-geofence-summary',
    rule: { kind: 'permissions', allOf: [PLACE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminPlacesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly days: number },
  ): Promise<Result<GeofenceSummary, PlacesFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const since = this.deps.clock.now().subtract({ hours: input.days * 24 });
    return this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          mode: this.deps.settings.get(market.marketId).autoArrival.mode,
          ...geofenceFigures(await this.deps.places.detectedSince(market, since, SUMMARY_LIMIT)),
        }),
      { readOnly: true },
    );
  }
}

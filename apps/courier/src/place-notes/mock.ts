import type { Job } from '../api/schemas';
import { ApiError } from '../api/client';
import type { Clock } from '../platform/clock/clock';
import type { PlacesApi } from './api';
import sample from './mock-places.json';
import type { Place, PlaceStop, StopPlace } from './schemas';

/** The mock's `places` settings (the API's are panel settings of the Market). */
const MOCK_MAX_NOTE_LENGTH = 280;
const MOCK_MAX_ACCESS_CODE = 40;
export const MOCK_NOTES_PER_DAY = 3;

/** What the mock keeps: the code itself, which views only report as present. */
type Stored = Omit<Place, 'hasAccessCode'> & { readonly accessCode: string | null };

interface Options {
  readonly clock: Clock;
  /** The mock backend's deliveries, which an arrival and its undo move. */
  readonly jobs: Map<string, Job>;
  readonly requireSession: () => void;
  /** The demo build: every stop already has something known about it. */
  readonly samplePlaces?: boolean;
}

const ARRIVAL = {
  pickup: { from: 'ASSIGNED', to: 'AT_PICKUP' },
  dropoff: { from: 'PICKED_UP', to: 'AT_DROPOFF' },
} as const;

/** The places routes in memory, for development and the screen tests. */
export function createMockPlaces({ clock, jobs, requireSession, samplePlaces }: Options) {
  /** By address, as the API keys a place. */
  const places = new Map<string, Stored>();
  const flags = {
    notesEnabled: true,
    accessCodesEnabled: true,
    lowConfidence: false,
    /** A server refusal of "pin is wrong" (it judges the live position). */
    pinRefusal: null as string | null,
    mode: 'shadow' as StopPlace['autoArrival']['mode'],
  };
  const arrivals = new Map<string, { arrivedAt: number; undoUntil: number }>();
  let nextId = 0;
  /** When this courier added each note, per address. */
  const noteTimes = new Map<string, number[]>();

  const emptyPlace = (): Stored => ({
    id: `mock-place-${(nextId += 1)}`,
    building: null,
    entrance: null,
    parking: null,
    accessCode: null,
    pin: null,
    notes: [],
  });

  const samplePlace = (): Stored => ({
    ...emptyPlace(),
    ...sample.place,
    notes: sample.place.notes.map((body, index) => ({
      id: `mock-sample-note-${index + 1}`,
      body,
      createdAt: new Date(clock.now() - 86_400_000).toISOString(),
      mine: false,
    })),
  });

  /** The job's stop, when the delivery is still the courier's to work on. */
  function addressOf(deliveryId: string, stop: PlaceStop): string {
    requireSession();
    const job = jobs.get(deliveryId);
    if (!job) throw new ApiError(404, 'delivery.not-found');
    return `${job[stop].address}|${job[stop].postcode}`;
  }

  function requireCurrentStop(deliveryId: string, stop: PlaceStop): void {
    const status = jobs.get(deliveryId)!.status;
    if (status !== ARRIVAL[stop].from && status !== ARRIVAL[stop].to) {
      throw new ApiError(409, 'places.not-current-stop');
    }
  }

  function publicPlace({ accessCode, ...rest }: Stored): Place {
    return { ...rest, hasAccessCode: flags.accessCodesEnabled && accessCode !== null };
  }

  function placeAt(address: string): Stored | null {
    if (!places.has(address) && samplePlaces) places.set(address, samplePlace());
    return places.get(address) ?? null;
  }

  function view(deliveryId: string, stop: PlaceStop): StopPlace {
    const found = placeAt(addressOf(deliveryId, stop));
    const arrival = arrivals.get(`${deliveryId}:${stop}`);
    const open = flags.mode === 'on' && arrival && arrival.undoUntil > clock.now();
    return {
      stop,
      place: found && publicPlace(found),
      lowConfidence: flags.lowConfidence,
      notesEnabled: flags.notesEnabled,
      accessCodesEnabled: flags.accessCodesEnabled,
      maxNoteLength: MOCK_MAX_NOTE_LENGTH,
      autoArrival: {
        mode: flags.mode,
        arrivedAt: open ? new Date(arrival.arrivedAt).toISOString() : null,
        undoUntil: open ? new Date(arrival.undoUntil).toISOString() : null,
      },
    };
  }

  /** As the API: a refusal is a rejected promise, never a throw. */
  const answer = <T>(build: () => T): Promise<T> => new Promise((resolve) => resolve(build()));

  const api: PlacesApi = {
    stopPlace: (deliveryId, stop) => answer(() => view(deliveryId, stop)),
    addPlaceNote: (deliveryId, stop, input) =>
      answer(() => {
        const address = addressOf(deliveryId, stop);
        if (!flags.notesEnabled) throw new ApiError(403, 'places.notes-disabled');
        const tooLong = [input.body, input.entrance, input.parking].some(
          (value) => (value?.length ?? 0) > MOCK_MAX_NOTE_LENGTH,
        );
        const codeTooLong = (input.accessCode?.length ?? 0) > MOCK_MAX_ACCESS_CODE;
        if (Object.keys(input).length === 0 || tooLong || codeTooLong) {
          throw new ApiError(400, 'validation.failed');
        }
        if (input.body) {
          const day = (noteTimes.get(address) ?? []).filter((at) => clock.now() - at < 86_400_000);
          if (day.length >= MOCK_NOTES_PER_DAY) throw new ApiError(429, 'places.note-limit');
          noteTimes.set(address, [...day, clock.now()]);
        }
        const before = placeAt(address) ?? emptyPlace();
        places.set(address, {
          ...before,
          ...(input.entrance === undefined ? {} : { entrance: input.entrance }),
          ...(input.parking === undefined ? {} : { parking: input.parking }),
          ...(input.accessCode === undefined ? {} : { accessCode: input.accessCode }),
          notes: input.body
            ? [
                {
                  id: `mock-note-${(nextId += 1)}`,
                  body: input.body,
                  createdAt: new Date(clock.now()).toISOString(),
                  mine: true,
                },
                ...before.notes,
              ]
            : before.notes,
        });
        return view(deliveryId, stop);
      }),
    revealAccessCode: (deliveryId, stop) =>
      answer(() => {
        const address = addressOf(deliveryId, stop);
        requireCurrentStop(deliveryId, stop);
        const code = placeAt(address)?.accessCode ?? null;
        return { accessCode: flags.accessCodesEnabled ? code : null };
      }),
    // One courier's correction alone does not move the pin here, as it may not on the server.
    correctPlacePin: (deliveryId, stop) =>
      answer(() => {
        addressOf(deliveryId, stop);
        requireCurrentStop(deliveryId, stop);
        if (flags.pinRefusal) throw new ApiError(422, flags.pinRefusal);
        return view(deliveryId, stop);
      }),
    undoAutoArrival: (deliveryId, stop) =>
      answer(() => {
        addressOf(deliveryId, stop);
        const key = `${deliveryId}:${stop}`;
        const arrival = arrivals.get(key);
        const job = jobs.get(deliveryId)!;
        if (!arrival || job.status !== ARRIVAL[stop].to) {
          throw new ApiError(409, 'places.nothing-to-undo');
        }
        if (arrival.undoUntil <= clock.now()) throw new ApiError(409, 'places.undo-expired');
        arrivals.delete(key);
        jobs.set(deliveryId, { ...job, status: ARRIVAL[stop].from });
        return view(deliveryId, stop);
      }),
  };

  /** What tests (and only tests) set up. */
  const inspect = {
    set: (change: Partial<typeof flags>) => {
      Object.assign(flags, change);
    },
    /** Something already known about a stop. */
    know: (deliveryId: string, stop: PlaceStop, known: Partial<Stored>) => {
      places.set(addressOf(deliveryId, stop), { ...emptyPlace(), ...known });
    },
    /** The geofence records the arrival for the courier, with an undo window. */
    arrive: (deliveryId: string, stop: PlaceStop, undoSeconds: number) => {
      const job = jobs.get(deliveryId)!;
      jobs.set(deliveryId, { ...job, status: ARRIVAL[stop].to });
      flags.mode = 'on';
      arrivals.set(`${deliveryId}:${stop}`, {
        arrivedAt: clock.now(),
        undoUntil: clock.now() + undoSeconds * 1000,
      });
    },
  };

  return { api, inspect };
}

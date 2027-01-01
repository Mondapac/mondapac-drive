import type { z } from 'zod';
import {
  revealedCode,
  stopPlace,
  type PinInput,
  type PlaceNoteInput,
  type PlaceStop,
  type RevealedCode,
  type StopPlace,
} from './schemas';

/** The places part of `CourierApi`; every call answers the stop as it now stands. */
export interface PlacesApi {
  stopPlace(deliveryId: string, stop: PlaceStop): Promise<StopPlace>;
  addPlaceNote(deliveryId: string, stop: PlaceStop, input: PlaceNoteInput): Promise<StopPlace>;
  /** Each reveal is audited. Refused `places.not-current-stop`. */
  revealAccessCode(deliveryId: string, stop: PlaceStop): Promise<RevealedCode>;
  /** Refused by the server's position checks (`places.pin-*`, `places.position-unknown`). */
  correctPlacePin(deliveryId: string, stop: PlaceStop, position: PinInput): Promise<StopPlace>;
  /** Refused `places.undo-expired` or `places.nothing-to-undo`. */
  undoAutoArrival(deliveryId: string, stop: PlaceStop): Promise<StopPlace>;
}

/** The HTTP client's `call`, so that sessions, timeouts and errors stay in one place. */
type Call = <T>(
  method: string,
  route: () => string,
  schema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

export function createHttpPlacesApi(call: Call, segment: (id: string) => string): PlacesApi {
  const base = (deliveryId: string, stop: PlaceStop) => () =>
    `/places/courier/deliveries/${segment(deliveryId)}/stops/${stop}`;
  const under = (deliveryId: string, stop: PlaceStop, path: string) => () =>
    `${base(deliveryId, stop)()}${path}`;
  return {
    stopPlace: (id, stop) => call('GET', base(id, stop), stopPlace),
    addPlaceNote: (id, stop, input) => call('POST', under(id, stop, '/notes'), stopPlace, input),
    revealAccessCode: (id, stop) =>
      call('POST', under(id, stop, '/access-code/reveal'), revealedCode),
    correctPlacePin: (id, stop, position) =>
      call('POST', under(id, stop, '/pin'), stopPlace, position),
    undoAutoArrival: (id, stop) => call('POST', under(id, stop, '/arrival/undo'), stopPlace, {}),
  };
}

/** A refused places request: a stable code API clients match on, and a message for people. */
export interface PlacesFailure {
  readonly code: string;
  readonly message: string;
}

export const failure = (code: string, message: string): PlacesFailure =>
  Object.freeze({ code, message });

export const ACCESS_DENIED = failure('access.denied', 'Not allowed');
export const DELIVERY_NOT_FOUND = failure('delivery.not-found', 'No such delivery');
export const PLACE_NOT_FOUND = failure('places.not-found', 'No such place');
export const NOTES_DISABLED = failure('places.notes-disabled', 'Address notes are turned off');
export const CODES_DISABLED = failure('places.access-codes-disabled', 'Gate codes are turned off');
export const TEXT_INVALID = failure(
  'places.text-invalid',
  'The text is too long or has bad characters',
);
export const PIN_DISABLED = failure('places.pin-disabled', 'Pin corrections are turned off');
export const PIN_INACCURATE = failure(
  'places.pin-inaccurate',
  'The location is not accurate enough; try again outside',
);
export const PIN_TOO_FAR = failure('places.pin-too-far', 'Too far from the address of this stop');
export const NOTHING_TO_UNDO = failure('places.nothing-to-undo', 'No automatic arrival to undo');
export const UNDO_EXPIRED = failure('places.undo-expired', 'The time to undo has passed');
export const NOT_CURRENT_STOP = failure(
  'places.not-current-stop',
  'This is only possible at the stop you are going to',
);
export const POSITION_UNKNOWN = failure(
  'places.position-unknown',
  'Your location is not known yet; keep location on and try again',
);
export const PIN_POSITION_MISMATCH = failure(
  'places.pin-position-mismatch',
  'That point is not where you are',
);
export const NOTE_LIMIT = failure('places.note-limit', 'No more notes for this address today');

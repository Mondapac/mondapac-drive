import { ApiError } from '../api/client';
import { t, type TranslationKey } from '../i18n';
import { errorMessage } from '../ui/errors';
import { PositionError, type PositionProblem } from './current-position';

const REFUSALS: Readonly<Record<string, TranslationKey>> = {
  'places.notes-disabled': 'places.errors.notesDisabled',
  'places.pin-inaccurate': 'places.errors.inaccurate',
  'places.position-unknown': 'places.errors.positionUnknown',
  'places.pin-position-mismatch': 'places.errors.positionMismatch',
  'places.pin-too-far': 'places.errors.tooFar',
  'places.pin-disabled': 'places.errors.pinDisabled',
  'places.not-current-stop': 'places.errors.notCurrentStop',
  'places.note-limit': 'places.errors.noteLimit',
  'places.access-codes-disabled': 'places.errors.codesDisabled',
  'places.text-invalid': 'places.errors.textInvalid',
  'places.undo-expired': 'places.errors.undoExpired',
  'places.nothing-to-undo': 'places.errors.nothingToUndo',
};

const POSITION: Readonly<Record<PositionProblem, TranslationKey>> = {
  denied: 'places.errors.locationOff',
  unavailable: 'places.errors.noFix',
  inaccurate: 'places.errors.inaccurate',
};

export function placeError(error: unknown): string {
  if (error instanceof PositionError) return t(POSITION[error.problem]);
  const key = error instanceof ApiError ? REFUSALS[error.code] : undefined;
  return key ? t(key) : errorMessage(error);
}

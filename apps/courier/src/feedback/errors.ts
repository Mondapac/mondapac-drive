import { ApiError } from '../api/client';
import { t, type TranslationKey } from '../i18n';
import { errorMessage } from '../ui/errors';

const REFUSALS: Readonly<Record<string, TranslationKey>> = {
  'feedback.already-rated': 'feedback.errors.alreadyRated',
  'feedback.too-early': 'feedback.errors.tooEarly',
  'feedback.too-late': 'feedback.errors.tooLate',
  'feedback.action-off': 'feedback.errors.off',
  'feedback.text-too-long': 'feedback.errors.textTooLong',
  'feedback.tag-unknown': 'feedback.errors.tagUnknown',
};

export function feedbackError(error: unknown): string {
  const key = error instanceof ApiError ? REFUSALS[error.code] : undefined;
  return key ? t(key) : errorMessage(error);
}

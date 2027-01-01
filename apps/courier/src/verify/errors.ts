import { ApiError } from '../api/client';
import { t, type TranslationKey } from '../i18n';
import { errorMessage } from '../ui/errors';

const REFUSALS: Readonly<Record<string, TranslationKey>> = {
  'verification.required': 'verify.errors.required',
  'verification.underage': 'verify.errors.underage',
  'verification.id-expired': 'verify.errors.expired',
  'verification.birth-date-required': 'verify.errors.birthDate',
  'verification.expiry-required': 'verify.errors.expiry',
  'verification.document-required': 'verify.errors.document',
  'verification.invalid-last4': 'verify.errors.last4',
  'verification.invalid-date': 'verify.errors.date',
  'verification.reason-required': 'verify.errors.reason',
  'verification.method-off': 'verify.errors.methodOff',
  'verification.image-off': 'verify.errors.imageOff',
  'verification.image-unknown': 'verify.errors.imageOff',
  'verification.wrong-stage': 'verify.errors.wrongStage',
  'verification.not-needed': 'verify.errors.notNeeded',
  'verification.too-many-checks': 'verify.errors.tooMany',
  'id-image.limit-reached': 'verify.errors.photoLimit',
};

export function verifyError(error: unknown): string {
  const key = error instanceof ApiError ? REFUSALS[error.code] : undefined;
  return key ? t(key) : errorMessage(error);
}

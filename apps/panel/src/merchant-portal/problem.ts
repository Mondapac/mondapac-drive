// The sentence for a refused portal call: the portal's own message, else a generic one.
import type { ApiFailure } from '../api/client.ts';

interface Translator {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
}

export function problemText(t: Translator, failure: ApiFailure): string {
  if (failure.code === 'request.throttled') {
    const minutes = Math.max(1, Math.ceil((failure.details?.retryAfterSeconds ?? 60) / 60));
    return t('merchantPortal.error.request.throttled', { minutes });
  }
  if (failure.code === 'password.rejected') {
    const rule = failure.details?.rule;
    const key = `merchantPortal.error.password.${rule ?? 'rejected'}`;
    return t.has(key) ? t(key) : t('merchantPortal.error.password.rejected');
  }
  const key = `merchantPortal.error.${failure.code}`;
  return t.has(key) ? t(key) : t('merchantPortal.error.unknown');
}

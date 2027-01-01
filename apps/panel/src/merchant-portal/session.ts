import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { serverGet } from '../server/server-fetch.ts';
import type { MerchantSession, PublicConfig } from './types.ts';

/** The merchant-user population's cookie name starts so (`__Host-session-merchant-user-<MARKET>`). */
export const MERCHANT_COOKIE_PREFIX = '__Host-session-merchant-user-';

/**
 * The merchant-user session for a portal page: a signed-out visitor goes to the portal's sign-in
 * (through `/merchant/session-ended` when the browser held a cookie the API rejected).
 */
export async function requireMerchantSession(): Promise<
  { readonly kind: 'ok'; readonly session: MerchantSession } | { readonly kind: 'unavailable' }
> {
  const read = await serverGet<MerchantSession>('identity/merchant-user/session');
  if (read.kind === 'ok') return { kind: 'ok', session: read.body };
  if (read.kind === 'forbidden') redirect('/merchant/sign-in');
  if (read.kind === 'signed-out') {
    const jar = await cookies();
    const hadSession = jar.getAll().some((c) => c.name.startsWith(MERCHANT_COOKIE_PREFIX));
    redirect(hadSession ? '/merchant/session-ended' : '/merchant/sign-in');
  }
  return { kind: 'unavailable' };
}

/** The Market's public portal settings, or null when they cannot be read. */
export async function publicConfig(): Promise<PublicConfig | null> {
  const read = await serverGet<PublicConfig>('merchant-portal/public/config', { anonymous: true });
  return read.kind === 'ok' ? read.body : null;
}

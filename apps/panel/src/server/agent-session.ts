import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { serverGet } from './server-fetch.ts';

/** The agent portal's session (`GET identity/agent/session`, package 56). */
export interface AgentSession {
  readonly accountId: string;
  readonly displayName: string;
  readonly email: string;
  readonly timezone: string | null;
  readonly locale: string | null;
  readonly csrfToken: string;
}

/** The agent population's cookie name starts so (`__Host-session-agent-<MARKET>`). */
export const AGENT_COOKIE_PREFIX = '__Host-session-agent-';

/**
 * The agent session for a portal page: a signed-out visitor goes to the portal's sign-in
 * (through `/agent/session-ended` when the browser held an agent cookie the API rejected).
 * The admin session is a separate population and is never read here.
 */
export async function requireAgentSession(): Promise<
  { readonly kind: 'ok'; readonly session: AgentSession } | { readonly kind: 'unavailable' }
> {
  const read = await serverGet<AgentSession>('identity/agent/session');
  if (read.kind === 'ok') return { kind: 'ok', session: read.body };
  // A refused account (403, e.g. turned off) goes straight to sign-in, which says why on its
  // next attempt; only a rejected cookie goes through the clearing route.
  if (read.kind === 'forbidden') redirect('/agent/sign-in');
  if (read.kind === 'signed-out') {
    const jar = await cookies();
    const hadSession = jar.getAll().some((c) => c.name.startsWith(AGENT_COOKIE_PREFIX));
    redirect(hadSession ? '/agent/session-ended' : '/agent/sign-in');
  }
  return { kind: 'unavailable' };
}

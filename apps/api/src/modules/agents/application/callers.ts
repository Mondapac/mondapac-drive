import type { CallContext } from '@mondapac-drive/shared-kernel';

/** The account of a signed-in admin, or null for any other actor. */
export function adminOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
}

/**
 * The account of a signed-in agent, or null for any other actor. An agent's account id comes
 * from the session, never from a path or a body.
 */
export function agentAccountOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'agent' ? actor.accountId : null;
}

/** The account of a signed-in courier (the courier app), or null for any other actor. */
export function courierAccountOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'courier' ? actor.accountId : null;
}

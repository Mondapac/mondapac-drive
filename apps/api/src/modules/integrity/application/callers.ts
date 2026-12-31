import type { CallContext } from '@mondapac-drive/shared-kernel';

/** The account of a signed-in admin, or null for any other actor. */
export function adminOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
}

/** The account of a signed-in courier (the courier app), or null for any other actor. */
export function courierOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'courier' ? actor.accountId : null;
}

export const isSystem = (context: CallContext): boolean => context.actor.kind === 'system';

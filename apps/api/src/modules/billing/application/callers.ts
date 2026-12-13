import type { CallContext, Id } from '@mondapac-drive/shared-kernel';

/** The account of the signed-in admin; null for any other actor. */
export function adminOf(context: CallContext): Id<'Account'> | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
}

/** Whether the actor is the Market's system actor (event subscribers). */
export function isSystem(context: CallContext): boolean {
  return context.actor.kind === 'system';
}

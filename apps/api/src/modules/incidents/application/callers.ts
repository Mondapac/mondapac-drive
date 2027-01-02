import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { IncidentSource } from '../domain/incident';

/** Who reports or reads, by population: the account (admin, courier) or the merchant. */
export interface Caller {
  readonly population: 'admin' | 'courier' | 'merchant';
  /** The admin's or courier's account id, or the merchant's id. */
  readonly id: string;
}

export function callerOf(context: CallContext): Caller | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated') return null;
  if (actor.population === 'admin') return { population: 'admin', id: actor.accountId };
  if (actor.population === 'courier') return { population: 'courier', id: actor.accountId };
  if (actor.population === 'merchant' && actor.merchantId !== null) {
    return { population: 'merchant', id: actor.merchantId };
  }
  return null;
}

/** The signed-in admin's account id, or null for any other actor. */
export function adminOf(context: CallContext): string | null {
  const caller = callerOf(context);
  return caller?.population === 'admin' ? caller.id : null;
}

export function sourceOf(caller: Caller): IncidentSource {
  return caller.population === 'admin' ? 'panel' : caller.population;
}

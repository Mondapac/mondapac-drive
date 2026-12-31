import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type { CourierApi } from '../api/client';
import { retryable } from '../outbox/outbox';
import { useServices } from '../providers';
import type { EmergencyInput } from './schemas';
import { patchStatus } from './status';

export const EMERGENCY_RETRY_MS = 5_000;

/**
 * unsent: the courier raised it and the server has not answered yet (retried every few seconds);
 * refused: the server will not take it, so the courier must rely on the call.
 */
export type EmergencyOutbox = 'idle' | 'unsent' | 'refused';

interface EmergencyStore {
  readonly state: () => EmergencyOutbox;
  readonly subscribe: (listener: () => void) => () => void;
  /** Sends now and, without an answer, again until it arrives. Never rejects. */
  readonly raise: (input: EmergencyInput, queryClient: QueryClient) => Promise<void>;
  /** Gives up an unsent emergency: the courier is safe, or signed out. */
  readonly cancel: () => void;
}

function createStore(api: CourierApi): EmergencyStore {
  let current: EmergencyOutbox = 'idle';
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raising again or cancelling makes an older send's answer irrelevant.
  let generation = 0;
  const listeners = new Set<() => void>();
  const set = (next: EmergencyOutbox) => {
    current = next;
    listeners.forEach((listener) => listener());
  };

  async function send(input: EmergencyInput, queryClient: QueryClient, mine: number) {
    try {
      const raised = await api.raiseEmergency(input);
      if (mine !== generation) return;
      void patchStatus(queryClient, (status) => ({ ...status, openEmergency: raised }));
      set('idle');
    } catch (error) {
      if (mine !== generation) return;
      if (!retryable(error)) {
        set('refused');
        return;
      }
      set('unsent');
      timer = setTimeout(() => void send(input, queryClient, mine), EMERGENCY_RETRY_MS);
    }
  }

  return {
    state: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    raise: (input, queryClient) => {
      clearTimeout(timer);
      generation += 1;
      set('unsent');
      return send(input, queryClient, generation);
    },
    cancel: () => {
      clearTimeout(timer);
      generation += 1;
      set('idle');
    },
  };
}

// One per API client, so every screen sees the same unsent emergency.
const stores = new WeakMap<CourierApi, EmergencyStore>();

export function useEmergencyStore() {
  const { api } = useServices();
  let store = stores.get(api);
  if (!store) {
    store = createStore(api);
    stores.set(api, store);
  }
  const state = useSyncExternalStore(store.subscribe, store.state, store.state);
  return { state, raise: store.raise, cancel: store.cancel };
}

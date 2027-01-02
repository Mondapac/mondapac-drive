import { useQuery, type QueryClient } from '@tanstack/react-query';
import { queryKeys, useServices, useSession } from '../providers';
import type { SafetyStatus } from './schemas';

/** How often the safety status is asked for while online and not sending heartbeats. */
export const SAFETY_IDLE_POLL_MS = 60_000;

const ROOT = ['safety', 'status'] as const;

export const safetyKeys = {
  status: (deliveryId: string | null) => [...ROOT, deliveryId] as const,
  avoids: ['safety', 'avoids'] as const,
};

/** The safety status for a delivery (or none). One cache entry per delivery asked about. */
export function useSafetyStatus(deliveryId: string | null, options: { pollMs?: number } = {}) {
  const { api } = useServices();
  const { session } = useSession();
  return useQuery({
    queryKey: safetyKeys.status(deliveryId),
    queryFn: () => api.safetyStatus(deliveryId),
    enabled: session !== null,
    ...(options.pollMs ? { refetchInterval: options.pollMs } : {}),
  });
}

type Patch = (status: SafetyStatus) => SafetyStatus;

function setAll(queryClient: QueryClient, patch: Patch): void {
  queryClient.setQueriesData<SafetyStatus>({ queryKey: ROOT }, (old) => old && patch(old));
}

/**
 * Changes what every cached status shows after the courier acted: an alert answered, a check-in
 * started. A status read already under way was asked before the action, so it is dropped (it
 * would undo the change), and the server is asked again.
 */
export async function patchStatus(queryClient: QueryClient, patch: Patch): Promise<void> {
  await queryClient.cancelQueries({ queryKey: ROOT });
  setAll(queryClient, patch);
  await queryClient.invalidateQueries({ queryKey: ROOT });
}

/**
 * A heartbeat's answer is the status for its delivery; the other entries take all of it except
 * the check-in requirement, which is about their own delivery.
 */
export function applyHeartbeat(
  queryClient: QueryClient,
  deliveryId: string | null,
  status: SafetyStatus,
): void {
  setAll(queryClient, (old) => ({
    ...status,
    checkIn: { ...old.checkIn, active: status.checkIn.active },
  }));
  queryClient.setQueryData(safetyKeys.status(deliveryId), status);
}

/** The fleet status, as the home screen reads it: whether online, and the delivery carried. */
export function useShift() {
  const { api } = useServices();
  const { session } = useSession();
  const status = useQuery({
    queryKey: queryKeys.status,
    queryFn: () => api.status(),
    enabled: session !== null,
  });
  const shift = status.data?.shift ?? 'offline';
  const activeDeliveryId = status.data?.activeDeliveryId ?? null;
  return {
    loaded: status.data !== undefined,
    online: shift !== 'offline',
    activeDeliveryId,
    carried: [
      ...(activeDeliveryId ? [activeDeliveryId] : []),
      ...(status.data?.openDeliveryIds ?? []),
    ],
  };
}

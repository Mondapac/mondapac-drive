import { useQuery } from '@tanstack/react-query';
import type { DeliveryStatus } from '../api/schemas';
import { useServices } from '../providers';
import type { DeliveryParcels, ScanStage } from './schemas';

export const parcelsKey = (deliveryId: string) => ['parcels', deliveryId] as const;

/** How often a blocked stop is asked again, so a dispatcher's override shows by itself. */
const BLOCKED_REFRESH_MS = 15_000;

export function scanStage(status: DeliveryStatus): ScanStage | null {
  if (status === 'ASSIGNED' || status === 'AT_PICKUP') return 'pickup';
  if (status === 'PICKED_UP' || status === 'AT_DROPOFF') return 'dropoff';
  return null;
}

/**
 * Whether the app holds the confirmation of a stop back. Only a required scan does: otherwise
 * the server decides, and its refusal is shown.
 */
function blocks(data: DeliveryParcels, stage: ScanStage): boolean {
  return data.policy[stage] === 'required' && data.guards[stage].state === 'blocked';
}

/** The parcels of a job and what they mean for the stop the courier is on. */
export function useCustody(deliveryId: string, status: DeliveryStatus) {
  const { api } = useServices();
  const stage = scanStage(status);
  const query = useQuery({
    queryKey: parcelsKey(deliveryId),
    queryFn: () => api.parcels(deliveryId),
    enabled: stage !== null,
    refetchInterval: ({ state }) =>
      stage && state.data && blocks(state.data, stage) ? BLOCKED_REFRESH_MS : false,
  });
  // Until the parcels are known nothing is held back: the server enforces the rule itself.
  const blocked = stage !== null && query.data !== undefined && blocks(query.data, stage);
  return { deliveryId, stage, query, blocked };
}
export type Custody = ReturnType<typeof useCustody>;

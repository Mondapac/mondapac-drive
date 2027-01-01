import { useQuery } from '@tanstack/react-query';
import type { DeliveryStatus } from '../api/schemas';
import { useServices } from '../providers';

export const checksKey = (deliveryId: string) => ['job-checks', deliveryId] as const;

/**
 * Whether the job is a return, its place in a multi-seller order, and whether the hand-over
 * waits for an ID check. Until the answer is known nothing is held back: the server refuses a
 * hand-over without a passed check (`verification.required`) by itself.
 */
export function useJobChecks(deliveryId: string, status: DeliveryStatus) {
  const { api } = useServices();
  const live = status !== 'DELIVERED' && status !== 'RETURNED' && status !== 'CANCELLED';
  const query = useQuery({
    queryKey: checksKey(deliveryId),
    queryFn: () => api.jobChecks(deliveryId),
    enabled: live,
    staleTime: 60_000,
  });
  const verification = query.data?.verification;
  const held =
    status === 'AT_DROPOFF' && verification !== undefined && verification.outcome !== 'passed';
  return { deliveryId, status, query, held };
}
export type JobChecksState = ReturnType<typeof useJobChecks>;

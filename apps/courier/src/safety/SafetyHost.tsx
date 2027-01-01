import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { nextStep } from '../domain/job-flow';
import { queryKeys, useOutbox, useServices, useSession } from '../providers';
import { syncSafetyReminders } from './device-reminders';
import { useEmergencyStore } from './emergency-store';
import { LongStopPrompt } from './LongStopPrompt';
import { currentPosition } from './position';
import {
  applyHeartbeat,
  patchStatus,
  SAFETY_IDLE_POLL_MS,
  useSafetyStatus,
  useShift,
} from './status';
import type { SafetyStatus } from './schemas';

/**
 * The safety work that goes on whatever screen is open: heartbeats while on a job or in an
 * emergency, the status poll while idle, the long-stop question and ending the check-in timer.
 * Mounted once, in the root layout.
 */
export function SafetyHost() {
  const { session } = useSession();
  const { cancel } = useEmergencyStore();
  // An unsent emergency belongs to the session that raised it.
  useEffect(() => {
    if (!session) cancel();
  }, [session, cancel]);
  return session ? <SafetyWatch /> : null;
}

function SafetyWatch() {
  const { online, activeDeliveryId, carried, loaded } = useShift();
  const { state } = useEmergencyStore();
  const poll = online || state !== 'idle';
  const query = useSafetyStatus(activeDeliveryId, poll ? { pollMs: SAFETY_IDLE_POLL_MS } : {});
  const status = query.data;
  const sharing =
    activeDeliveryId !== null || state !== 'idle' || (status?.openEmergency ?? null) !== null;

  useHeartbeat(sharing ? (status?.heartbeatSeconds ?? 0) : 0, activeDeliveryId);
  useCheckInEnd(status?.checkIn.active ?? null, loaded ? carried : null, query.dataUpdatedAt);
  useReminders(status ?? null);

  return status ? <LongStopPrompt status={status} deliveryId={activeDeliveryId} /> : null;
}

/**
 * Keeps the phone's own safety reminders in step with the status, so the check-in and an
 * "Are you OK?" check still reach the courier once the app is in the background or closed.
 */
function useReminders(status: SafetyStatus | null): void {
  const { clock } = useServices();
  useEffect(() => {
    void syncSafetyReminders(status, clock.now());
  }, [status, clock]);
}

/** Sends the position every `seconds` (0: never), and at once when the app is opened again. */
function useHeartbeat(seconds: number, deliveryId: string | null): void {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const sending = useRef(false);

  useEffect(() => {
    if (seconds <= 0) return;
    const beat = async () => {
      if (sending.current) return;
      sending.current = true;
      try {
        const position = await currentPosition();
        if (!position) return;
        const answer = await api.safetyHeartbeat({ ...position, deliveryId });
        applyHeartbeat(queryClient, deliveryId, answer);
      } catch {
        // No signal: the next beat carries a newer position anyway.
      } finally {
        sending.current = false;
      }
    };
    const timer = setInterval(() => void beat(), seconds * 1000);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void beat();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [seconds, deliveryId, api, queryClient]);
}

/**
 * Ends the check-in once its delivery is finished (also when the update still waits for signal)
 * or is no longer this courier's. A failed end is tried again at the next status read.
 */
function useCheckInEnd(
  active: { readonly id: string; readonly deliveryId: string | null } | null,
  carried: readonly string[] | null,
  readAt: number,
): void {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const { entries } = useOutbox();
  const sending = useRef(false);
  const deliveryId = active?.deliveryId ?? null;
  // Only the cache: the job screen reads the job, this watches how it ends.
  const job = useQuery({
    queryKey: queryKeys.job(deliveryId ?? ''),
    queryFn: () => api.job(deliveryId ?? ''),
    enabled: false,
  }).data;
  const over =
    deliveryId !== null &&
    ((job !== undefined && nextStep(job.status) === 'finished') ||
      entries.some(
        (entry) =>
          entry.deliveryId === deliveryId &&
          (entry.event.type === 'delivered' || entry.event.type === 'delivery_failed'),
      ) ||
      (carried !== null && !carried.includes(deliveryId)));
  const id = over ? (active?.id ?? null) : null;

  useEffect(() => {
    if (!id || sending.current) return;
    sending.current = true;
    api
      .endCheckIn(id)
      .then(() =>
        patchStatus(queryClient, (current) => ({
          ...current,
          checkIn: { ...current.checkIn, active: null },
        })),
      )
      .catch(() => undefined)
      .finally(() => {
        sending.current = false;
      });
  }, [id, readAt, api, queryClient]);
}

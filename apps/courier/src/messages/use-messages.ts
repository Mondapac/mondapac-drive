import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CourierMessage } from '../api/schemas';
import { queryKeys, useServices } from '../providers';
import { seenMessageMemory } from '../session/session-store';

/** How often the list refreshes while a screen shows it; pushes bring new ones sooner. */
const MESSAGES_POLL_MS = 60_000;

/**
 * How many messages are newer than the newest one the courier has opened. The list is newest
 * first and its ids are opaque, so "newer" means "listed before the seen id"; when the seen id is
 * unknown (never opened, or already past the 30 days the API keeps) all of them count.
 */
export function unreadCount(items: readonly CourierMessage[], seenId: string | null): number {
  if (seenId === null) return items.length;
  const at = items.findIndex((message) => message.id === seenId);
  return at === -1 ? items.length : at;
}

/** Dispatch's messages and the unread count; `markSeen` records the newest as seen. */
export function useMessages() {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const messages = useQuery({
    queryKey: queryKeys.messages,
    queryFn: () => api.messages(),
    refetchInterval: MESSAGES_POLL_MS,
  });
  const seen = useQuery({
    queryKey: queryKeys.seenMessage,
    queryFn: () => seenMessageMemory.get(),
    staleTime: Infinity,
  });
  const markSeen = useMutation({
    mutationFn: async (messageId: string) => {
      await seenMessageMemory.set(messageId);
      return messageId;
    },
    onSuccess: (messageId) => queryClient.setQueryData(queryKeys.seenMessage, messageId),
  });
  const items = messages.data?.items ?? [];
  // Until the seen id is read, nothing is called unread: no dot flashes up on every start.
  const unread = seen.isSuccess && messages.data ? unreadCount(items, seen.data) : 0;
  return { messages, items, unread, markSeen: markSeen.mutate };
}

import { useQuery } from '@tanstack/react-query';
import { currentLocale } from '../i18n';
import { useServices } from '../providers';
import { chatKey, pollInterval } from './chat-state';

/** A delivery's chat and calling state; `poll` while the chat is on screen. */
export function useConversation(deliveryId: string, { poll = false } = {}) {
  const { api } = useServices();
  return useQuery({
    queryKey: chatKey(deliveryId),
    queryFn: () => api.conversation(deliveryId, currentLocale().code),
    refetchInterval: poll ? (query) => pollInterval(query.state.data) : false,
  });
}

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { queryKeys } from '../providers';
import { devicePush } from './device-push';
import { onceEach, type PushService } from './push-service';

interface Props {
  /** The courier is signed in: a push for nobody opens nothing. */
  readonly signedIn: boolean;
  /** Opens the messages screen (a tap on "New message from dispatch"). */
  readonly onOpen: () => void;
  readonly push?: PushService;
}

/**
 * Handles "New message from dispatch" pushes anywhere in the app. One that arrives while the app
 * is open only refreshes the list (the courier may be mid-delivery, so no screen is taken over);
 * a tap opens the messages screen. Each message id is acted on once per kind of arrival.
 */
export function MessagePushRouter({ signedIn, onOpen, push = devicePush }: Props) {
  const queryClient = useQueryClient();
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    if (!signedIn) return;
    const refreshOnce = onceEach();
    const openOnce = onceEach();
    return push.onMessage((messageId, how) => {
      if (how === 'received') {
        if (refreshOnce(messageId)) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.messages });
        }
        return;
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages });
      if (openOnce(messageId)) open.current();
    });
  }, [push, queryClient, signedIn]);

  return null;
}

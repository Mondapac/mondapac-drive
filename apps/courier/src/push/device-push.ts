import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { pushDevice } from '../api/schemas';
import { t } from '../i18n';
import { messageIdOf, offerIdOf, type PushService } from './push-service';

// An offer that arrives while the app is open still alerts the courier, who may be on another
// screen; the offer card itself comes from the API.
Notifications.setNotificationHandler({
  handleNotification: () =>
    Promise.resolve({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
});

/** Offers expire in seconds, so Android gets them on a high-importance channel. */
async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('default', {
    name: t('push.channel'),
    importance: Notifications.AndroidImportance.HIGH,
    // The push names nobody, but the lock screen still shows only that an offer came in.
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

/** Expo's push service; the token is Expo's (`ExponentPushToken[…]`), never the raw device one. */
export const devicePush: PushService = {
  async deviceToken() {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
    try {
      await ensureChannel();
      let permission = await Notifications.getPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await Notifications.requestPermissionsAsync();
      }
      if (!permission.granted) return null;
      // The project id comes from the EAS config (Constants); a simulator has no token.
      const { data } = await Notifications.getExpoPushTokenAsync();
      const parsed = pushDevice.safeParse({ token: data, platform: Platform.OS });
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  },
  onOffer(listener) {
    return subscribe(
      (notification) => offerIdOf(notification.request.content.data),
      (offerId) => listener(offerId),
    );
  },
  onMessage(listener) {
    return subscribe((notification) => messageIdOf(notification.request.content.data), listener);
  },
};

/**
 * Listens for pushes `idOf` recognises. A tap is cleared once handled, so a later return to the
 * screen does not replay it; a tap another kind of push owns is left for its own subscriber.
 */
function subscribe(
  idOf: (notification: Notifications.Notification) => string | null,
  listener: (id: string, how: 'received' | 'opened') => void,
): () => void {
  // The web preview has no notifications at all (expo-notifications throws there).
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return () => undefined;
  const received = Notifications.addNotificationReceivedListener((notification) => {
    const id = idOf(notification);
    if (id) listener(id, 'received');
  });
  const tapped = Notifications.addNotificationResponseReceivedListener((response) => {
    const id = idOf(response.notification);
    if (!id) return;
    Notifications.clearLastNotificationResponse();
    listener(id, 'opened');
  });
  // A tap that opened the app from the background or from closed.
  const last = Notifications.getLastNotificationResponse();
  const lastId = last ? idOf(last.notification) : null;
  if (lastId) {
    Notifications.clearLastNotificationResponse();
    listener(lastId, 'opened');
  }
  return () => {
    received.remove();
    tapped.remove();
  };
}

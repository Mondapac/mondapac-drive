import * as Haptics from 'expo-haptics';
import { Vibration } from 'react-native';

/**
 * Touch feedback, the way driver apps confirm a step without the courier looking at the phone.
 * Each call takes the courier's vibration preference; a phone without a motor does nothing.
 */
export const haptics = {
  /** A light tick: a tab, a toggle. */
  tap(enabled: boolean) {
    if (enabled) void Haptics.selectionAsync().catch(() => undefined);
  },
  /** A step confirmed (accepted, arrived, picked up, delivered). */
  success(enabled: boolean) {
    if (enabled)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => undefined,
      );
  },
  /** Something needs attention (a refusal, an offer about to run out). */
  warning(enabled: boolean) {
    if (enabled)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(
        () => undefined,
      );
  },
  /** A new offer: three long pulses, felt in a pocket or a phone mount. */
  offer(enabled: boolean) {
    if (enabled) Vibration.vibrate(OFFER_PATTERN);
  },
  stop() {
    Vibration.cancel();
  },
};

/** Wait, buzz, pause, buzz… in milliseconds (Android reads it as off/on pairs). */
export const OFFER_PATTERN = [0, 450, 250, 450, 250, 450];

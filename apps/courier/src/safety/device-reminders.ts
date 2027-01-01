import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { createReminderSync, type ReminderScheduler } from './reminders';

/** Local notifications through expo-notifications; nothing on the web preview. */
const deviceScheduler: ReminderScheduler = {
  async schedule(reminder) {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
    await Notifications.scheduleNotificationAsync({
      // The same identifier replaces the earlier reminder of its kind.
      identifier: reminder.id,
      content: {
        title: reminder.title,
        body: reminder.body,
        sound: true,
        data: { safety: reminder.id },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(reminder.at),
        channelId: 'default',
      },
    });
  },
  async cancel(id) {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
    await Notifications.cancelScheduledNotificationAsync(id);
  },
};

/** The app's one reminder sync: the safety host and the background task both use it. */
export const syncSafetyReminders = createReminderSync(deviceScheduler);

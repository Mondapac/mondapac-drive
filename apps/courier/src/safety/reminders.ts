import { t } from '../i18n';
import type { SafetyStatus } from './schemas';

/**
 * Safety reminders the phone shows by itself, also while the app is in the background or
 * closed: the check-in when it falls due, and "Are you OK?" when operations' long-stop check
 * is waiting for an answer. JavaScript timers stop in the background, so these are scheduled
 * with the operating system (local notifications); a tap opens the app on the answer.
 */
export type ReminderId = 'safety-check-in' | 'safety-check';

export interface Reminder {
  readonly id: ReminderId;
  /** When to show it, in milliseconds since the epoch. */
  readonly at: number;
  readonly title: string;
  readonly body: string;
  /** What the reminder is for; the same key is not scheduled again. */
  readonly key: string;
}

/** The operating system's notification scheduler (device-reminders.ts), faked in tests. */
export interface ReminderScheduler {
  schedule(reminder: Reminder): Promise<void>;
  cancel(id: ReminderId): Promise<void>;
}

const ALL: readonly ReminderId[] = ['safety-check-in', 'safety-check'];
/** A reminder due now still goes through the scheduler, a second from now. */
const SOON_MS = 1_000;

/** The reminders a status asks for at `now`. */
export function plannedReminders(status: SafetyStatus | null, now: number): Reminder[] {
  if (!status) return [];
  const planned: Reminder[] = [];
  const active = status.checkIn.active;
  if (active) {
    planned.push({
      id: 'safety-check-in',
      at: Math.max(now + SOON_MS, Date.parse(active.dueAt)),
      title: t('safety.reminder.checkInTitle'),
      body: t('safety.reminder.checkInBody'),
      key: `${active.id}@${active.dueAt}`,
    });
  }
  const check = status.pendingCheck;
  if (check && check.status === 'checking') {
    planned.push({
      id: 'safety-check',
      at: now + SOON_MS,
      title: t('safety.longStop.title'),
      body: t('safety.reminder.checkBody'),
      key: check.id,
    });
  }
  return planned;
}

/**
 * Keeps the scheduled reminders in step with a status: schedules what is new, cancels what is
 * no longer asked for. Remembers what it scheduled (per app process), so a status read again
 * does not show the same reminder twice.
 */
export function createReminderSync(scheduler: ReminderScheduler) {
  const scheduled = new Map<ReminderId, string>();
  return async (status: SafetyStatus | null, now: number): Promise<void> => {
    const planned = plannedReminders(status, now);
    for (const id of ALL) {
      const next = planned.find((reminder) => reminder.id === id);
      const current = scheduled.get(id);
      try {
        if (!next) {
          if (current !== undefined) {
            scheduled.delete(id);
            await scheduler.cancel(id);
          }
          continue;
        }
        if (current === next.key) continue;
        scheduled.set(id, next.key);
        await scheduler.schedule(next);
      } catch {
        // No permission or no notifications on this device: the in-app card still asks.
        scheduled.delete(id);
      }
    }
  };
}

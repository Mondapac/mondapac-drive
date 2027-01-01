import { createMockCourierApi } from '../src/api/mock/mock-client';
import {
  handleLocationUpdate,
  resetSafetyBeat,
  type TaskDeps,
} from '../src/location/background-task';
import { fakeClock } from '../src/platform/clock/clock';
import {
  createReminderSync,
  plannedReminders,
  type Reminder,
  type ReminderId,
  type ReminderScheduler,
} from '../src/safety/reminders';
import { MOCK_HEARTBEAT_SECONDS } from '../src/safety/mock';
import type { SafetyStatus } from '../src/safety/schemas';

// Safety while the app is in the background (package 91 follow-up): the location task sends the
// safety heartbeat on a job, and the check-in and "Are you OK?" reminders are scheduled with the
// phone, since JavaScript timers stop in the background.

const NOW = Date.parse('2027-01-01T10:00:00Z');

const status = (change: Partial<SafetyStatus> = {}): SafetyStatus => ({
  emergency: { enabled: true, dialNumber: '000' },
  heartbeatSeconds: 20,
  openEmergency: null,
  pendingCheck: null,
  checkIn: { required: false, reason: null, active: null },
  notices: [],
  reports: { enabled: true, kinds: [] },
  contact: null,
  ...change,
});

const activeCheckIn = (dueAt: string) => ({
  id: 'check-in-1',
  deliveryId: 'delivery-1',
  reason: 'night' as const,
  dueAt,
  intervalMinutes: 15,
  startedAt: '2027-01-01T09:45:00Z',
});

const longStop = {
  id: 'alert-1',
  kind: 'long-stop' as const,
  status: 'checking' as const,
  raisedAt: '2027-01-01T09:59:00Z',
  courierSafeAt: null,
};

function recordingScheduler() {
  const scheduled: Reminder[] = [];
  const cancelled: ReminderId[] = [];
  const scheduler: ReminderScheduler = {
    schedule: (reminder) => {
      scheduled.push(reminder);
      return Promise.resolve();
    },
    cancel: (id) => {
      cancelled.push(id);
      return Promise.resolve();
    },
  };
  return { scheduler, scheduled, cancelled };
}

describe('safety reminders', () => {
  it('plans the check-in at its due time and an "Are you OK?" check at once', () => {
    const planned = plannedReminders(
      status({
        checkIn: { required: true, reason: 'night', active: activeCheckIn('2027-01-01T10:15:00Z') },
        pendingCheck: longStop,
      }),
      NOW,
    );
    expect(planned.map((reminder) => [reminder.id, new Date(reminder.at).toISOString()])).toEqual([
      ['safety-check-in', '2027-01-01T10:15:00.000Z'],
      ['safety-check', '2027-01-01T10:00:01.000Z'],
    ]);
    for (const reminder of planned) {
      expect(reminder.title).not.toContain('safety.');
      expect(reminder.body).not.toContain('safety.');
    }
  });

  it('shows an overdue check-in right away, and plans nothing without a status', () => {
    const [reminder] = plannedReminders(
      status({
        checkIn: { required: true, reason: 'night', active: activeCheckIn('2027-01-01T09:00:00Z') },
      }),
      NOW,
    );
    expect(reminder?.at).toBe(NOW + 1_000);
    expect(plannedReminders(null, NOW)).toEqual([]);
  });

  it('schedules each reminder once, moves it when the check-in is answered, and cancels it after', async () => {
    const { scheduler, scheduled, cancelled } = recordingScheduler();
    const sync = createReminderSync(scheduler);
    const first = status({
      checkIn: { required: true, reason: 'night', active: activeCheckIn('2027-01-01T10:15:00Z') },
    });

    await sync(first, NOW);
    await sync(first, NOW + 20_000);
    expect(scheduled).toHaveLength(1);

    // Answered: the next one is due 15 minutes later.
    await sync(
      status({
        checkIn: { required: true, reason: 'night', active: activeCheckIn('2027-01-01T10:30:00Z') },
      }),
      NOW + 60_000,
    );
    expect(scheduled.map((reminder) => reminder.key)).toEqual([
      'check-in-1@2027-01-01T10:15:00Z',
      'check-in-1@2027-01-01T10:30:00Z',
    ]);

    await sync(status(), NOW + 120_000);
    expect(cancelled).toEqual(['safety-check-in']);
  });

  it('carries on when the phone refuses notifications', async () => {
    const sync = createReminderSync({
      schedule: () => Promise.reject(new Error('no permission')),
      cancel: () => Promise.resolve(),
    });
    await expect(sync(status({ pendingCheck: longStop }), NOW)).resolves.toBeUndefined();
  });
});

describe('the safety heartbeat from the background location task', () => {
  const fix = (timestamp: number) => ({
    timestamp,
    coords: { latitude: -27.5, longitude: 153, accuracy: 9.6, heading: null, speed: null },
  });

  async function deps(activeDelivery: string | null) {
    resetSafetyBeat();
    const clock = fakeClock(NOW);
    const mock = createMockCourierApi({ clock });
    const session = await mock.api.signIn({ email: 'courier@example.test', password: 'secret-1' });
    const synced: SafetyStatus[] = [];
    const value: TaskDeps = {
      api: () => mock.api,
      session: () => Promise.resolve(session),
      isOnline: () => Promise.resolve(true),
      stopUpdates: () => Promise.resolve(),
      clearSession: () => Promise.resolve(),
      safety: {
        activeDelivery: () => activeDelivery,
        now: () => clock.now(),
        syncReminders: (answer) => {
          synced.push(answer);
          return Promise.resolve();
        },
      },
    };
    return { value, mock, clock, synced };
  }

  it('sends the newest fix on a job, at most every heartbeat interval, and syncs the reminders', async () => {
    const { value, mock, clock, synced } = await deps('delivery-1');
    await handleLocationUpdate({ data: { locations: [fix(NOW - 5_000), fix(NOW)] } }, value);
    expect(mock.safety.heartbeats).toEqual([
      { lat: -27.5, lng: 153, accuracyMetres: 10, deliveryId: 'delivery-1' },
    ]);
    expect(synced).toHaveLength(1);

    clock.advance(5_000);
    await handleLocationUpdate({ data: { locations: [fix(clock.now())] } }, value);
    expect(mock.safety.heartbeats).toHaveLength(1);

    clock.advance(MOCK_HEARTBEAT_SECONDS * 1000);
    await handleLocationUpdate({ data: { locations: [fix(clock.now())] } }, value);
    expect(mock.safety.heartbeats).toHaveLength(2);
    // Tracking still gets every fix.
    expect(mock.inspect.pings()).toHaveLength(4);
  });

  it('sends nothing off a job without an emergency', async () => {
    const { value, mock } = await deps(null);
    await handleLocationUpdate({ data: { locations: [fix(NOW)] } }, value);
    expect(mock.safety.heartbeats).toHaveLength(0);
    expect(mock.inspect.pings()).toHaveLength(1);
  });
});

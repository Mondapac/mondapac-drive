import { ApiError } from '../api/client';
import type { Clock } from '../platform/clock/clock';
import type { SafetyApi } from './api';
import type {
  CheckIn,
  EmergencyContact,
  HeartbeatInput,
  EmergencyInput,
  SafetyAlert,
  SafetyReport,
  SafetyStatus,
  SafetyZone,
} from './schemas';
import { REPORT_KINDS } from './schemas';

export const MOCK_HEARTBEAT_SECONDS = 60;
export const MOCK_CHECK_IN_MINUTES = 15;

interface Options {
  readonly clock: Clock;
  /** Throws 401 when nobody is signed in, as the rest of the mock does. */
  readonly requireSession: () => void;
  readonly dialNumber: string;
  /** "Suburb postcode" of a job's stop, for a report; null when the job is unknown. */
  readonly placeOf: (deliveryId: string, stop: 'pickup' | 'dropoff') => string | null;
  /** The demo build: a weather notice and a check-in at the door, so both can be seen. */
  readonly sample?: boolean;
}

/** What a test (or the demo) may set on the mock's safety side. */
export interface MockSafetyState {
  emergencyEnabled: boolean;
  heartbeatSeconds: number;
  checkInReason: CheckIn['reason'] | null;
  notices: readonly SafetyZone[];
  reportsEnabled: boolean;
  openEmergency: SafetyAlert | null;
  pendingCheck: SafetyAlert | null;
}

export function createMockSafety(options: Options) {
  const { clock, requireSession } = options;
  const at = (offsetMs = 0) => new Date(clock.now() + offsetMs).toISOString();
  const state: MockSafetyState = {
    emergencyEnabled: true,
    heartbeatSeconds: MOCK_HEARTBEAT_SECONDS,
    checkInReason: options.sample ? 'flagged-address' : null,
    notices: options.sample
      ? [
          {
            id: 'mock-zone-1',
            serviceAreaCode: null,
            center: null,
            radiusMetres: null,
            reason: 'Severe storm warning',
            startsAt: at(),
            until: at(2 * 3_600_000),
            endedAt: null,
          },
        ]
      : [],
    reportsEnabled: true,
    openEmergency: null,
    pendingCheck: null,
  };
  let contact: EmergencyContact | null = null;
  let active: CheckIn | null = null;
  let avoids: SafetyReport[] = [];
  let sequence = 0;
  const heartbeats: HeartbeatInput[] = [];
  const emergencies: EmergencyInput[] = [];
  const ended: string[] = [];
  const reports: SafetyReport[] = [];

  const status = (deliveryId: string | null | undefined): SafetyStatus => ({
    emergency: { enabled: state.emergencyEnabled, dialNumber: options.dialNumber },
    heartbeatSeconds: state.heartbeatSeconds,
    openEmergency: state.openEmergency,
    pendingCheck: state.pendingCheck,
    checkIn: {
      required: Boolean(deliveryId) && state.checkInReason !== null,
      reason: deliveryId ? state.checkInReason : null,
      active,
    },
    notices: [...state.notices],
    reports: { enabled: state.reportsEnabled, kinds: [...REPORT_KINDS] },
    contact,
  });

  const answer = <T>(value: () => T): Promise<T> =>
    new Promise((resolve) => {
      requireSession();
      resolve(value());
    });

  const activeCheckIn = (id: string): CheckIn => {
    if (active?.id !== id) throw new ApiError(404, 'safety.check-in.not-found');
    return active;
  };

  const api: SafetyApi = {
    safetyStatus: (deliveryId) => answer(() => status(deliveryId)),
    safetyHeartbeat: (input) =>
      answer(() => {
        heartbeats.push(input);
        return status(input.deliveryId);
      }),
    raiseEmergency: (input) =>
      answer(() => {
        emergencies.push(input);
        state.openEmergency ??= {
          id: `mock-alert-${++sequence}`,
          kind: 'emergency',
          status: 'open',
          raisedAt: at(),
          courierSafeAt: null,
        };
        return state.openEmergency;
      }),
    markSafe: (id) =>
      answer(() => {
        const open = state.openEmergency;
        if (open?.id !== id) throw new ApiError(404, 'safety.alert.not-found');
        state.openEmergency = { ...open, courierSafeAt: at() };
        return state.openEmergency;
      }),
    answerCheck: (id) =>
      answer(() => {
        const check = state.pendingCheck;
        if (check?.id !== id) throw new ApiError(404, 'safety.alert.not-found');
        state.pendingCheck = null;
        return { ...check, status: 'cancelled' as const };
      }),
    saveEmergencyContact: (input) =>
      answer(() => {
        contact = {
          name: input.name,
          phone: input.phone,
          relation: input.relation ?? null,
          updatedAt: at(),
        };
        return contact;
      }),
    removeEmergencyContact: () =>
      answer(() => {
        contact = null;
      }),
    startCheckIn: (deliveryId) =>
      answer(() => {
        active ??= {
          id: `mock-check-in-${++sequence}`,
          deliveryId,
          reason: state.checkInReason ?? 'night',
          dueAt: at(MOCK_CHECK_IN_MINUTES * 60_000),
          intervalMinutes: MOCK_CHECK_IN_MINUTES,
          startedAt: at(),
        };
        return active;
      }),
    checkInOk: (id) =>
      answer(() => {
        active = { ...activeCheckIn(id), dueAt: at(MOCK_CHECK_IN_MINUTES * 60_000) };
        return active;
      }),
    endCheckIn: (id) =>
      answer(() => {
        const done = activeCheckIn(id);
        active = null;
        ended.push(id);
        return done;
      }),
    reportSafetyIssue: (input) =>
      answer(() => {
        const created: SafetyReport = {
          id: `mock-report-${++sequence}`,
          kind: input.kind,
          stop: input.stop,
          place: options.placeOf(input.deliveryId, input.stop) ?? '',
          avoid: input.avoid,
          avoidUntil: null,
          createdAt: at(),
        };
        reports.push(created);
        if (input.avoid) avoids = [created, ...avoids];
        return created;
      }),
    avoidedPlaces: () => answer(() => avoids),
    removeAvoidedPlace: (id) =>
      answer(() => {
        avoids = avoids.filter((item) => item.id !== id);
      }),
  };

  return {
    api,
    state,
    heartbeats,
    emergencies,
    reports,
    ended,
    activeCheckIn: () => active,
  };
}

import type { z } from 'zod';
import type { ROUTES } from '../api/http-client';
import {
  alert,
  avoidList,
  checkIn,
  emergencyContact,
  report,
  safetyStatus,
  type CheckIn,
  type ContactInput,
  type EmergencyContact,
  type EmergencyInput,
  type HeartbeatInput,
  type ReportInput,
  type SafetyAlert,
  type SafetyReport,
  type SafetyStatus,
} from './schemas';

/** The safety part of the CourierApi port (handoff 91). */
export interface SafetyApi {
  safetyStatus(deliveryId: string | null): Promise<SafetyStatus>;
  safetyHeartbeat(input: HeartbeatInput): Promise<SafetyStatus>;
  raiseEmergency(input: EmergencyInput): Promise<SafetyAlert>;
  markSafe(alertId: string): Promise<SafetyAlert>;
  answerCheck(alertId: string): Promise<SafetyAlert>;
  saveEmergencyContact(input: ContactInput): Promise<EmergencyContact>;
  removeEmergencyContact(): Promise<void>;
  startCheckIn(deliveryId: string): Promise<CheckIn>;
  checkInOk(id: string): Promise<CheckIn>;
  endCheckIn(id: string): Promise<CheckIn>;
  reportSafetyIssue(input: ReportInput): Promise<SafetyReport>;
  avoidedPlaces(): Promise<readonly SafetyReport[]>;
  removeAvoidedPlace(reportId: string): Promise<void>;
}

/** The HTTP adapter's own `call`: auth, timeout, errors and parsing are its job. */
export type SafetyCall = <T>(
  method: string,
  route: string | (() => string),
  schema: z.ZodType<T> | null,
  body?: unknown,
) => Promise<T>;

export function httpSafetyApi(call: SafetyCall, routes: typeof ROUTES): SafetyApi {
  return {
    safetyStatus: (deliveryId) => call('GET', () => routes.safetyStatus(deliveryId), safetyStatus),
    safetyHeartbeat: (input) => call('POST', routes.safetyHeartbeat, safetyStatus, input),
    raiseEmergency: (input) => call('POST', routes.safetyEmergency, alert, input),
    markSafe: (id) => call('POST', () => routes.safetySafe(id), alert, {}),
    answerCheck: (id) => call('POST', () => routes.safetyAlertOk(id), alert, {}),
    saveEmergencyContact: (input) => call('PUT', routes.safetyContact, emergencyContact, input),
    removeEmergencyContact: () => call('DELETE', routes.safetyContact, null),
    startCheckIn: (deliveryId) => call('POST', routes.safetyCheckIns, checkIn, { deliveryId }),
    checkInOk: (id) => call('POST', () => routes.safetyCheckInOk(id), checkIn, {}),
    endCheckIn: (id) => call('POST', () => routes.safetyCheckInEnd(id), checkIn, {}),
    reportSafetyIssue: (input) => call('POST', routes.safetyReports, report, input),
    avoidedPlaces: async () => (await call('GET', routes.safetyAvoids, avoidList)).items,
    removeAvoidedPlace: (id) => call('DELETE', () => routes.safetyAvoid(id), null),
  };
}

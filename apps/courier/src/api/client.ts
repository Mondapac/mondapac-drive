import type { ChatApi } from '../chat/chat-api';
import type {
  CourierStatement,
  DeliveryPay,
  InstantOverview,
  RequestedInstant,
  StatementPeriod,
} from '../earnings/schemas';

import type {
  CourierSession,
  CourierSettings,
  CourierStatus,
  DirectAssignment,
  DirectDeclineReason,
  EarningsBalance,
  EarningsSummary,
  FailureReason,
  Job,
  LocationPing,
  Money,
  Offer,
  PushDevice,
  ShiftState,
  SignInInput,
  ApplyInput,
  CourierProfile,
  CourierMessages,
  CourierShiftPlan,
  CourierRoute,
  CourierReferral,
  OnboardingRules,
  PayoutOnboardingLink,
  VehicleInput,
} from './schemas';
import type { DeliveryParcels, ScanInput, ScanResult } from '../scan/schemas';
import type { OpenShiftsApi } from '../open-shifts/api';
import type { PlacesApi } from '../place-notes/api';
import type { SafetyApi } from '../safety/api';

/** Proof the courier collected at the door. The server checks the PIN, never the app. */
export type ProofInput = { kind: 'pin'; pin: string } | { kind: 'photo'; photoRef: string };

/** What the courier reports about a job. The delivery API enforces the lifecycle. */
export type JobEvent =
  | { type: 'arrived_at_pickup' }
  | { type: 'picked_up'; temperatureCelsius?: number }
  | { type: 'arrived_at_dropoff' }
  | { type: 'delivered'; proof: ProofInput; temperatureCelsius?: number }
  | { type: 'delivery_failed'; reason: FailureReason; details?: string };

/** A photo on the device, already compressed, ready to upload. */
export interface PhotoFile {
  readonly uri: string;
  readonly mimeType: 'image/jpeg';
}

/** A refusal of the API, with its stable code (such as `cold-chain.breach`). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }
}

/**
 * Everything the app asks of the backend. Two adapters implement it: HTTP for the real API and
 * a mock that runs the app and its tests before the backend routes exist.
 */
export interface CourierApi extends ChatApi, PlacesApi, OpenShiftsApi, SafetyApi {
  signIn(input: SignInInput): Promise<CourierSession>;
  signOut(): Promise<void>;
  settings(): Promise<CourierSettings>;
  status(): Promise<CourierStatus>;
  setShift(state: Extract<ShiftState, 'online' | 'offline'>): Promise<CourierStatus>;
  currentOffer(): Promise<Offer | null>;
  acceptOffer(offerId: string): Promise<{ deliveryId: string }>;
  declineOffer(offerId: string): Promise<void>;
  /**
   * Whether dispatch gave the courier this delivery directly, and the reasons to decline it
   * (handoff 80). 404 `dispatch.not-found` when the delivery is not the courier's.
   */
  directAssignment(deliveryId: string): Promise<DirectAssignment>;
  /**
   * Declines a direct assignment before pickup (employees): the delivery leaves the courier and
   * goes back to dispatch. Refusals: 400 `validation.failed`, 404 `dispatch.not-found`.
   */
  declineDirectAssignment(deliveryId: string, reason: DirectDeclineReason): Promise<void>;
  job(deliveryId: string): Promise<Job>;
  recordEvent(deliveryId: string, event: JobEvent): Promise<Job>;
  uploadProofPhoto(deliveryId: string, photo: PhotoFile): Promise<{ photoRef: string }>;
  sendPings(pings: readonly LocationPing[]): Promise<void>;
  earnings(): Promise<EarningsSummary>;
  /** The courier's fleet profile; null before the courier has applied (404 from fleet). */
  profile(): Promise<CourierProfile | null>;
  /** The Market's onboarding rules; null while the API does not send them yet. */
  onboardingRules(): Promise<OnboardingRules | null>;
  applyAsCourier(input: ApplyInput): Promise<CourierProfile>;
  addVehicle(input: VehicleInput): Promise<CourierProfile>;
  submitDocument(upload: DocumentUpload): Promise<CourierProfile>;
  payoutOnboardingLink(): Promise<PayoutOnboardingLink>;
  /** Whether the courier is linked to a recruiting agent (`GET /agents/courier/referral`). */
  referral(): Promise<CourierReferral>;
  /**
   * Links the courier to the agent whose referral code this is, before the first paid delivery.
   * Refusals: 422 agents.referral-code-rejected, 409 agents.courier-already-referred and
   * agents.courier-has-deliveries.
   */
  linkReferral(code: string): Promise<CourierReferral>;
  /** The balance and the latest `limit` ledger entries (1 to 200), newest first. */
  balance(limit: number): Promise<EarningsBalance>;
  /** What can be cashed out to a debit card now, its fee, and recent cash-outs (handoff 97). */
  instantOverview(): Promise<InstantOverview>;
  /** Cashes out `amount` (fee included) now; `key` is one idempotency key per tap. */
  requestInstant(amount: Money, key: string): Promise<RequestedInstant>;
  /** The statement of the week or tax year holding today. */
  statement(period: StatementPeriod): Promise<CourierStatement>;
  /** The same statement as CSV text, to share. */
  statementCsv(period: StatementPeriod): Promise<string>;
  /** What one delivery paid, part by part. */
  deliveryPay(deliveryId: string): Promise<DeliveryPay>;
  /** This week's and next week's published shifts (empty weeks for a contractor). */
  shiftPlan(): Promise<CourierShiftPlan>;
  /** Dispatch's messages to this courier, newest first (kept 30 days). */
  messages(): Promise<CourierMessages>;
  /** The multi-drop route dispatch released to this courier; null when there is none. */
  route(): Promise<CourierRoute | null>;
  /** Registers this device for offer pushes; one device per session, replaced on each call. */
  registerPushDevice(device: PushDevice): Promise<void>;
  /** Stops offer pushes to this session's device; idempotent. */
  removePushDevice(): Promise<void>;
  /** A job's parcels, the scanning rules of its stops and whether they hold it back. */
  parcels(deliveryId: string): Promise<DeliveryParcels>;
  /** Records parcel codes the courier scanned or typed at a stop (handoff 93). */
  scanParcels(deliveryId: string, input: ScanInput): Promise<ScanResult>;
  /**
   * Reports this install to fraud review (`POST /integrity/courier/device`, handoff 99): its
   * random install id, mocked fixes since the last report, the root or jailbreak hint.
   */
  reportIntegrityDevice(report: IntegrityDeviceReport): Promise<IntegrityStatus>;
}

/** What the app reports about its install (handoff 99); never a hardware id or a location. */
export interface IntegrityDeviceReport {
  readonly installId: string;
  readonly mockReadings: number;
  readonly tampered: boolean;
}

/** Whether an admin's decision requires a photo for every delivery for now. */
export interface IntegrityStatus {
  readonly photoProofRequired: boolean;
}

/**
 * The delivery the courier accepted, kept on the device: fleet does not report the active
 * delivery yet (`activeDeliveryId` is null), so the app remembers it to return to the job after
 * a restart. The server's answer wins once it has one.
 */
export interface ActiveJobMemory {
  current(): string | null;
  remember(deliveryId: string): Promise<void>;
  forget(): Promise<void>;
}

/** The session the adapters attach to every call (bearer token and `x-market-id`). */
export interface SessionSource {
  current(): CourierSession | null;
}

/** A document file on the device, ready to upload (PDF, or an image re-encoded on the device). */
export interface DocumentFile {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
}

/** One document the courier submits for review (`POST /fleet/courier/me/documents`). */
export interface DocumentUpload {
  readonly type: string;
  readonly file: DocumentFile;
  /** For a document of one vehicle, such as its registration. */
  readonly vehicleId?: string;
  /** For a document that expires: an instant with an offset. */
  readonly expiresAt?: string;
}

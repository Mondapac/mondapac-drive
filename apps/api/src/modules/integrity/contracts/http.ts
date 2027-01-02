// Integrity's HTTP contract (handoff 99). Times are ISO instants; evidence is numbers and codes.

// ---- courier (the courier app; key integrity.device.report) -----------------------------
/**
 * `POST /integrity/courier/device { installId, mockReadings, tampered }` 200
 * {@link CourierIntegrity}: the app's install id (a random UUID it keeps), mock-location
 * readings since its last report, the root/jailbreak hint.
 * `GET /integrity/courier/me` 200 {@link CourierIntegrity}.
 */
export interface CourierIntegrity {
  readonly photoProofRequired: boolean;
}

// ---- admin (keys integrity.case.view, integrity.case.decide) -----------------------------
export interface CaseSummary {
  readonly caseId: string;
  readonly courierId: string;
  readonly status: 'open' | 'decided';
  readonly score: number;
  readonly high: boolean;
  readonly signalCount: number;
  readonly openedAt: string;
  readonly lastSignalAt: string;
  readonly decision: 'warn' | 'require-photo' | 'suspend' | 'dismiss' | null;
  readonly decidedAt: string | null;
  readonly photoProofUntil: string | null;
}

export interface SignalView {
  readonly signalId: string;
  readonly courierId: string;
  readonly kind: string;
  readonly mode: 'shadow' | 'on';
  readonly score: number;
  readonly deliveryId: string | null;
  readonly evidence: Readonly<Record<string, number | string | boolean>>;
  readonly detectedAt: string;
}

/** `GET /integrity/admin/cases?status=open|decided` 200. */
export interface CaseList {
  readonly cases: readonly CaseSummary[];
}

/** `GET /integrity/admin/cases/:caseId` 200 (audited). */
export interface CaseDetail extends CaseSummary {
  readonly reason: string | null;
  readonly decidedBy: string | null;
  readonly signals: readonly SignalView[];
}

/**
 * `POST /integrity/admin/cases/:caseId/decision { decision, reason }` 200 {@link CaseSummary}.
 * 409 `integrity.case-state` once decided.
 */
export interface DecisionBody {
  readonly decision: 'warn' | 'require-photo' | 'suspend' | 'dismiss';
  readonly reason: string;
}

/** `GET /integrity/admin/signals?days=1..30` 200: the tuning view. */
export interface SignalTuning {
  readonly days: number;
  readonly counts: readonly {
    readonly kind: string;
    readonly mode: 'shadow' | 'on';
    readonly count: number;
  }[];
  readonly shadow: readonly SignalView[];
}

// The safety API (package 91) as the courier app and the panel read it. Times are ISO 8601
// instants; points are WGS84 degrees; distances whole metres. Every number and switch comes from
// the Market's `safety` settings (Settings > Courier safety).

/** What a courier can report about a stop. */
export type ReportKind =
  | 'aggressive-person'
  | 'harassment'
  | 'dangerous-animal'
  | 'unsafe-access'
  | 'unsafe-area'
  | 'other';

/** off: nothing; shadow: recorded for the panel only, the courier is not asked; on: acts. */
export type FeatureState = 'off' | 'shadow' | 'on';

/** emergency: the courier pressed the button; missed-check-in; long-stop: no movement off a stop. */
export type AlertKind = 'emergency' | 'missed-check-in' | 'long-stop';

/**
 * checking: the courier is asked "are you OK?" (long stop), ops not yet; open: ops must act;
 * acknowledged: someone in ops took it; resolved; cancelled: the courier answered in time.
 */
export type AlertStatus = 'checking' | 'open' | 'acknowledged' | 'resolved' | 'cancelled';

export interface Point {
  readonly lat: number;
  readonly lng: number;
}

/** A place couriers must not be sent: a whole service area or a circle. */
export interface SafetyZone {
  readonly id: string;
  readonly serviceAreaCode: string | null;
  readonly center: Point | null;
  readonly radiusMetres: number | null;
  readonly reason: string;
  readonly startsAt: string;
  readonly until: string;
  readonly endedAt: string | null;
  readonly createdBy: string;
  readonly endedBy: string | null;
}

// ---------------------------------------------------------------------------------------------
// Courier app (population courier). The courier is always the session's account.

export interface EmergencyContact {
  readonly name: string;
  readonly phone: string;
  /** Free text such as "partner" or "brother"; null when not given. */
  readonly relation: string | null;
  readonly updatedAt: string;
}

export interface CourierCheckIn {
  readonly id: string;
  readonly deliveryId: string | null;
  readonly reason: 'night' | 'flagged-address';
  /** The courier must tap "I'm OK" by this instant (plus the grace minutes). */
  readonly dueAt: string;
  readonly intervalMinutes: number;
  readonly startedAt: string;
}

export interface CourierAlert {
  readonly id: string;
  readonly kind: AlertKind;
  readonly status: AlertStatus;
  readonly raisedAt: string;
  /** For an emergency: the courier said they are safe now (ops still close it). */
  readonly courierSafeAt: string | null;
}

/**
 * GET /safety/courier/status?deliveryId= and the answer of POST /safety/courier/heartbeat: what
 * the app shows and how often it should send the position.
 */
export interface CourierSafetyStatus {
  readonly emergency: {
    readonly enabled: boolean;
    /** The number the app dials (Market file; 000 in AU). */
    readonly dialNumber: string;
  };
  /** Send POST /safety/courier/heartbeat this often while on a job or in an emergency; 0: never. */
  readonly heartbeatSeconds: number;
  /** The open emergency of this courier, if any: the app keeps sharing the position. */
  readonly openEmergency: CourierAlert | null;
  /** A long-stop check waiting for "I'm OK" (POST /safety/courier/alerts/:id/ok). */
  readonly pendingCheck: CourierAlert | null;
  readonly checkIn: {
    /** Whether the delivery asked about (deliveryId) needs a check-in timer now. */
    readonly required: boolean;
    readonly reason: 'night' | 'flagged-address' | null;
    readonly active: CourierCheckIn | null;
  };
  /** Unsafe zones the courier is in or near (shown as a notice). */
  readonly notices: readonly SafetyZone[];
  readonly reports: { readonly enabled: boolean; readonly kinds: readonly ReportKind[] };
  readonly contact: EmergencyContact | null;
}

/** POST /safety/courier/heartbeat */
export interface HeartbeatBody {
  readonly lat: number;
  readonly lng: number;
  readonly accuracyMetres?: number;
  /** The delivery the courier is on, if any. */
  readonly deliveryId?: string | null;
}

/** POST /safety/courier/emergency -> CourierAlert (an open one is answered again, not doubled). */
export interface RaiseEmergencyBody {
  readonly lat?: number;
  readonly lng?: number;
  readonly accuracyMetres?: number;
  readonly deliveryId?: string | null;
}

/** POST /safety/courier/emergency/:alertId/safe -> CourierAlert. Body: {}. */

/** PUT /safety/courier/contact -> EmergencyContact; DELETE /safety/courier/contact -> 204. */
export interface ContactBody {
  readonly name: string;
  readonly phone: string;
  readonly relation?: string | null;
}

/** POST /safety/courier/check-ins -> CourierCheckIn (the active one is answered again). */
export interface StartCheckInBody {
  readonly deliveryId?: string | null;
}
/** POST /safety/courier/check-ins/:id/ok and /end -> CourierCheckIn. Body: {}. */
/** POST /safety/courier/alerts/:id/ok -> CourierAlert (answers a long-stop check). Body: {}. */

/** POST /safety/courier/reports -> CourierReport */
export interface ReportBody {
  readonly deliveryId: string;
  readonly stop: 'pickup' | 'dropoff';
  readonly kind: ReportKind;
  readonly note?: string | null;
  /** "Don't send me there again": no effect on the courier's ranking or pay. */
  readonly avoid: boolean;
}

export interface CourierReport {
  readonly id: string;
  readonly kind: ReportKind;
  readonly stop: 'pickup' | 'dropoff';
  /** Suburb and postcode only. */
  readonly place: string;
  readonly avoid: boolean;
  readonly avoidUntil: string | null;
  readonly createdAt: string;
}

/** GET /safety/courier/avoids -> { items }; DELETE /safety/courier/avoids/:reportId -> 204. */
export interface CourierAvoidList {
  readonly items: readonly CourierReport[];
}

// ---------------------------------------------------------------------------------------------
// Panel (population admin).

/** GET /safety/admin/summary: badge counts. */
export interface SafetySummary {
  readonly openAlerts: number;
  readonly openEmergencies: number;
  readonly newReports: number;
  readonly activeZones: number;
  readonly shadowAlertsToday: number;
}

export interface AdminAlert {
  readonly id: string;
  readonly kind: AlertKind;
  readonly status: AlertStatus;
  /** Recorded in shadow mode: nobody was asked or told. */
  readonly shadow: boolean;
  readonly courierId: string;
  readonly deliveryId: string | null;
  readonly raisedAt: string;
  /** The last position the courier shared, while the alert is not closed (null once closed). */
  readonly lastPoint:
    (Point & { readonly accuracyMetres: number | null; readonly at: string }) | null;
  readonly courierSafeAt: string | null;
  readonly acknowledgedBy: string | null;
  readonly acknowledgedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: string | null;
  readonly resolutionNote: string | null;
  /** When the on-call mail went out; null: not (yet) sent or no address set. */
  readonly notifiedAt: string | null;
}

/** GET /safety/admin/alerts/:id: the alert with the courier's emergency contact (safety.alert.respond). */
export interface AdminAlertDetail extends AdminAlert {
  readonly contact: EmergencyContact | null;
}

/** GET /safety/admin/alerts?status=active|closed|shadow&kind= -> { items } (newest first, 200 max). */
export interface AdminAlertList {
  readonly items: readonly AdminAlert[];
}

/** POST /safety/admin/alerts/:id/acknowledge (body {}) and /resolve (body ResolveBody). */
export interface ResolveBody {
  readonly note: string;
}

export type ReportStatus = 'new' | 'reviewed' | 'dismissed';

export interface AdminReport {
  readonly id: string;
  readonly courierId: string;
  readonly deliveryId: string;
  readonly kind: ReportKind;
  readonly stop: 'pickup' | 'dropoff';
  readonly note: string | null;
  /** The stop's address as booked. */
  readonly address: string;
  readonly point: Point;
  readonly avoid: boolean;
  readonly avoidUntil: string | null;
  readonly status: ReportStatus;
  /** Ops marked the place: later jobs there need a check-in timer. */
  readonly flagged: boolean;
  readonly flaggedUntil: string | null;
  readonly createdAt: string;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
  readonly reviewNote: string | null;
}

/** GET /safety/admin/reports?status=new|reviewed|dismissed|all -> { items } (newest first). */
export interface AdminReportList {
  readonly items: readonly AdminReport[];
}

/** POST /safety/admin/reports/:id/review -> AdminReport */
export interface ReviewReportBody {
  readonly decision: 'reviewed' | 'dismissed';
  /** Flag the place for check-ins (days from settings `reports.flagDays`). */
  readonly flagPlace: boolean;
  readonly note?: string | null;
}

/** GET /safety/admin/zones?active=true|false -> { items } */
export interface SafetyZoneList {
  readonly items: readonly SafetyZone[];
}

/**
 * POST /safety/admin/zones -> SafetyZone. Either `serviceAreaCode` or `center` + `radiusMetres`.
 * `until` is an instant with offset or a local `YYYY-MM-DDTHH:MM` in the Market's zone, at most
 * `zones.maxHours` ahead.
 */
export interface CreateZoneBody {
  readonly serviceAreaCode?: string | null;
  readonly center?: Point | null;
  readonly radiusMetres?: number | null;
  readonly reason: string;
  readonly until: string;
}

/** POST /safety/admin/zones/:id/end -> SafetyZone. Body: {}. */

// The safety API as the panel reads it (apps/api/src/modules/safety/contracts/http.ts). Times are
// ISO 8601 instants, points WGS84 degrees, distances whole metres.

export type AlertKind = 'emergency' | 'missed-check-in' | 'long-stop';
export const ALERT_KINDS: readonly AlertKind[] = ['emergency', 'missed-check-in', 'long-stop'];

export type AlertStatus = 'checking' | 'open' | 'acknowledged' | 'resolved' | 'cancelled';

export interface Point {
  readonly lat: number;
  readonly lng: number;
}

export interface EmergencyContact {
  readonly name: string;
  readonly phone: string;
  readonly relation: string | null;
  readonly updatedAt: string;
}

export interface AdminAlert {
  readonly id: string;
  readonly kind: AlertKind;
  readonly status: AlertStatus;
  readonly shadow: boolean;
  readonly courierId: string;
  readonly deliveryId: string | null;
  readonly raisedAt: string;
  readonly lastPoint:
    (Point & { readonly accuracyMetres: number | null; readonly at: string }) | null;
  readonly courierSafeAt: string | null;
  readonly acknowledgedBy: string | null;
  readonly acknowledgedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: string | null;
  readonly resolutionNote: string | null;
  readonly notifiedAt: string | null;
}

export interface AdminAlertDetail extends AdminAlert {
  readonly contact: EmergencyContact | null;
}

export type ReportKind =
  | 'aggressive-person'
  | 'harassment'
  | 'dangerous-animal'
  | 'unsafe-access'
  | 'unsafe-area'
  | 'other';

export interface AdminReport {
  readonly id: string;
  readonly courierId: string;
  readonly deliveryId: string;
  readonly kind: ReportKind;
  readonly stop: 'pickup' | 'dropoff';
  readonly note: string | null;
  readonly address: string;
  readonly point: Point;
  readonly avoid: boolean;
  readonly avoidUntil: string | null;
  readonly status: 'new' | 'reviewed' | 'dismissed';
  readonly flagged: boolean;
  readonly flaggedUntil: string | null;
  readonly createdAt: string;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
  readonly reviewNote: string | null;
}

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

export interface SafetySummary {
  readonly openAlerts: number;
  readonly openEmergencies: number;
  readonly newReports: number;
  readonly activeZones: number;
  readonly shadowAlertsToday: number;
}

export const SAFETY_KEYS = {
  view: 'safety.alert.view',
  respond: 'safety.alert.respond',
  zones: 'safety.zone.manage',
} as const;

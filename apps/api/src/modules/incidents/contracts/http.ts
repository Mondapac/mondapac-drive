// The incidents API as the panel, the courier app and merchants read it (handoff 92). Times are
// ISO 8601 instants; money is integer minor units as decimal text, in `currency`; account ids
// name admins and couriers (the panel shows names).

export type IncidentType =
  | 'damaged'
  | 'missing-item'
  | 'not-received'
  | 'late'
  | 'cold-chain-breach'
  | 'courier-conduct'
  | 'recipient-conduct'
  | 'vehicle-accident'
  | 'safety';
export type IncidentSource = 'panel' | 'courier' | 'merchant' | 'tracking';
export type IncidentStatus = 'open' | 'investigating' | 'resolved' | 'closed';
export type Resolution = 'credit' | 'no-credit';
export type CreditStatus = 'pending' | 'approved' | 'rejected';
export type EvidenceKind =
  | 'proof-photo'
  | 'temperature-log'
  | 'gps-trail'
  | 'chat'
  | 'photo'
  | 'document'
  | 'note';

export interface IncidentRow {
  readonly id: string;
  readonly type: IncidentType;
  readonly source: IncidentSource;
  readonly status: IncidentStatus;
  readonly summary: string;
  readonly deliveryId: string | null;
  readonly deliveryNumber: number | null;
  readonly merchantId: string | null;
  readonly sellerName: string | null;
  readonly courierId: string | null;
  readonly reportedBy: string;
  readonly reportedAt: string;
  readonly dueAt: string;
  readonly overdue: boolean;
  readonly ownerId: string | null;
  readonly resolution: Resolution | null;
  readonly creditStatus: CreditStatus | null;
  readonly creditAmount: string | null;
  readonly currency: string | null;
  readonly version: number;
}

export interface IncidentList {
  readonly incidents: readonly IncidentRow[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly open: number;
  readonly overdue: number;
}

export interface EvidenceItem {
  readonly id: string;
  readonly kind: EvidenceKind;
  /** A delivery id (what Drive keeps: open the delivery's page) or an https link. */
  readonly reference: string | null;
  readonly note: string | null;
  readonly addedBy: string;
  readonly addedAt: string;
}

export interface ActivityItem {
  readonly id: string;
  readonly kind: string;
  readonly actor: string;
  readonly note: string | null;
  readonly data: Readonly<Record<string, string | number | boolean>> | null;
  readonly occurredAt: string;
}

export interface IncidentDetail extends IncidentRow {
  readonly resolutionNote: string | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: string | null;
  readonly closedBy: string | null;
  readonly closedAt: string | null;
  readonly credit: {
    readonly amount: string;
    readonly currency: string;
    readonly status: CreditStatus;
    readonly proposedBy: string;
    readonly decidedBy: string | null;
    readonly decidedAt: string | null;
  } | null;
  readonly adjustment: {
    readonly amount: string;
    readonly entryId: string;
    readonly by: string;
    readonly at: string;
  } | null;
  readonly evidence: readonly EvidenceItem[];
  readonly activity: readonly ActivityItem[];
  /** The largest credit proposable now, or null when none can be proposed. */
  readonly creditable: string | null;
  /** A credit above this waits for a second admin. */
  readonly creditApprovalThreshold: string;
  /** The largest courier adjustment, either way. */
  readonly adjustmentMax: string;
  /** The Market's currency. */
  readonly marketCurrency: string;
}

export interface RateRow {
  readonly key: string;
  readonly incidents: number;
  readonly deliveries: number;
  readonly perThousand: number | null;
  readonly credited: string;
}

export interface IncidentReport {
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly truncated: boolean;
  readonly deliveries: number;
  readonly incidents: number;
  readonly perThousand: number | null;
  readonly credited: string;
  readonly resolved: number;
  readonly resolvedInTime: number;
  readonly medianHoursToResolve: number | null;
  readonly byType: readonly RateRow[];
  readonly bySeller: readonly RateRow[];
  readonly byCourier: readonly RateRow[];
}

/** What a courier or merchant reads of an incident: no admin, note or courier. */
export interface ReporterIncident {
  readonly id: string;
  readonly type: IncidentType;
  readonly status: IncidentStatus;
  readonly summary: string;
  readonly deliveryId: string | null;
  readonly reportedAt: string;
  readonly dueAt: string;
  readonly resolution: Resolution | null;
  /** A merchant sees an approved credit; a courier never sees money. */
  readonly creditAmount?: string | null;
  readonly currency?: string | null;
}

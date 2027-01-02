// The incident and claims centre (package 92, `apps/api/src/modules/incidents/contracts/http.ts`).
// Money is integer minor units as decimal text beside its currency; times are ISO instants.

export const INCIDENT_KEYS = {
  view: 'incidents.incident.view',
  manage: 'incidents.incident.manage',
  propose: 'incidents.credit.propose',
  approve: 'incidents.credit.approve',
  report: 'incidents.report.view',
  adjust: 'payouts.adjustment.record',
} as const;

export const INCIDENT_TYPES = [
  'damaged',
  'missing-item',
  'not-received',
  'late',
  'cold-chain-breach',
  'courier-conduct',
  'recipient-conduct',
  'vehicle-accident',
  'safety',
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

/** Types that may be reported without a delivery. */
export const DELIVERY_OPTIONAL: readonly IncidentType[] = ['vehicle-accident', 'safety'];

export const INCIDENT_STATUSES = ['open', 'investigating', 'resolved', 'closed'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

/** The list's tabs: each status, the overdue ones, and all. */
export const INCIDENT_TABS = [
  'open',
  'investigating',
  'overdue',
  'resolved',
  'closed',
  'all',
] as const;
export type IncidentTab = (typeof INCIDENT_TABS)[number];

export const EVIDENCE_KINDS = [
  'photo',
  'document',
  'note',
  'proof-photo',
  'temperature-log',
  'gps-trail',
  'chat',
] as const;
/** What an admin adds by hand; the rest Drive attaches when the incident is reported. */
export const ADDABLE_EVIDENCE = ['photo', 'document', 'note'] as const;

export const REPORT_DAYS = [7, 30, 90] as const;

export interface IncidentRow {
  readonly id: string;
  readonly type: IncidentType;
  readonly source: 'panel' | 'courier' | 'merchant' | 'tracking';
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
  readonly resolution: 'credit' | 'no-credit' | null;
  readonly creditStatus: 'pending' | 'approved' | 'rejected' | null;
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
  readonly kind: (typeof EVIDENCE_KINDS)[number];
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
    readonly status: 'pending' | 'approved' | 'rejected';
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
  readonly creditable: string | null;
  readonly creditApprovalThreshold: string;
  readonly adjustmentMax: string;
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
  /** More incidents than one report reads: the counts cover the newest ones. */
  readonly truncated: boolean;
  readonly incidents: number;
  readonly deliveries: number;
  readonly perThousand: number | null;
  readonly credited: string;
  readonly resolved: number;
  readonly resolvedInTime: number;
  readonly medianHoursToResolve: number | null;
  readonly byType: readonly RateRow[];
  readonly bySeller: readonly RateRow[];
  readonly byCourier: readonly RateRow[];
}

/** The API query of a tab. */
export function queryOfTab(tab: IncidentTab): string {
  if (tab === 'all') return '';
  if (tab === 'overdue') return 'overdue=true';
  return `status=${tab}`;
}

import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  INCIDENT_TYPES,
  type IncidentStatus,
  type IncidentType,
  type Resolution,
} from './incident';

// The incidents report (handoff 92): incidents per 1000 deliveries of a period, by type, by
// seller and by courier, with the credits they cost and how soon they were resolved. Deliveries
// are those booked in the period and not cancelled (reporting's read model); an incident counts
// in the period it was reported.

/** One incident as the report counts it. */
export interface CountedIncident {
  readonly type: IncidentType;
  readonly sellerName: string | null;
  readonly courierId: string | null;
  readonly status: IncidentStatus;
  readonly resolution: Resolution | null;
  /** Minor units of an approved credit, 0 without one. */
  readonly creditApproved: bigint;
  readonly reportedAt: Temporal.Instant;
  readonly resolvedAt: Temporal.Instant | null;
  readonly dueAt: Temporal.Instant;
}

export interface RateRow {
  /** The type, the seller's name or the courier's account id. */
  readonly key: string;
  readonly incidents: number;
  /** The group's deliveries of the period (by type: all of them). */
  readonly deliveries: number;
  /** Incidents per 1000 deliveries, one decimal; null without deliveries. */
  readonly perThousand: number | null;
  readonly credited: bigint;
}

export interface IncidentReport {
  readonly deliveries: number;
  readonly incidents: number;
  readonly perThousand: number | null;
  readonly credited: bigint;
  /** Resolved within the due time, of those resolved. */
  readonly resolvedInTime: number;
  readonly resolved: number;
  /** Median hours from report to resolution, one decimal; null without a resolution. */
  readonly medianHoursToResolve: number | null;
  readonly byType: readonly RateRow[];
  readonly bySeller: readonly RateRow[];
  readonly byCourier: readonly RateRow[];
}

/** Most sellers and couriers listed, highest rate first. */
export const TOP_GROUPS = 20;

const rate = (incidents: number, deliveries: number): number | null =>
  deliveries === 0 ? null : Math.round((incidents * 10_000) / deliveries) / 10;

interface Tally {
  incidents: number;
  credited: bigint;
}

function tally(map: Map<string, Tally>, key: string, credit: bigint): void {
  const entry = map.get(key) ?? { incidents: 0, credited: 0n };
  entry.incidents += 1;
  entry.credited += credit;
  map.set(key, entry);
}

/** Highest rate first, then most incidents, then key; at most {@link TOP_GROUPS}. */
function ranked(map: Map<string, Tally>, deliveriesOf: (key: string) => number): RateRow[] {
  return [...map.entries()]
    .map(([key, t]) => {
      const deliveries = deliveriesOf(key);
      return {
        key,
        incidents: t.incidents,
        deliveries,
        perThousand: rate(t.incidents, deliveries),
        credited: t.credited,
      };
    })
    .sort(
      (a, b) =>
        (b.perThousand ?? Infinity) - (a.perThousand ?? Infinity) ||
        b.incidents - a.incidents ||
        (a.key < b.key ? -1 : 1),
    )
    .slice(0, TOP_GROUPS);
}

/** Lower-case trimmed: the seller key reporting groups by. */
export const sellerKey = (name: string): string => name.trim().toLowerCase();

export function incidentReport(
  incidents: readonly CountedIncident[],
  volumes: {
    readonly total: number;
    readonly bySeller: ReadonlyMap<string, number>;
    readonly byCourier: ReadonlyMap<string, number>;
  },
): IncidentReport {
  const byType = new Map<string, Tally>(
    INCIDENT_TYPES.map((type) => [type, { incidents: 0, credited: 0n }]),
  );
  const bySeller = new Map<string, Tally>();
  const byCourier = new Map<string, Tally>();
  let credited = 0n;
  let resolved = 0;
  let inTime = 0;
  const hours: number[] = [];
  for (const incident of incidents) {
    credited += incident.creditApproved;
    tally(byType, incident.type, incident.creditApproved);
    if (incident.sellerName !== null)
      tally(bySeller, sellerKey(incident.sellerName), incident.creditApproved);
    if (incident.courierId !== null) tally(byCourier, incident.courierId, incident.creditApproved);
    if (incident.resolvedAt !== null) {
      resolved += 1;
      if (Temporal.Instant.compare(incident.resolvedAt, incident.dueAt) <= 0) inTime += 1;
      hours.push(incident.reportedAt.until(incident.resolvedAt).total('hours'));
    }
  }
  hours.sort((a, b) => a - b);
  const middle = hours.length >> 1;
  const median =
    hours.length === 0
      ? null
      : hours.length % 2 === 1
        ? hours[middle]!
        : (hours[middle - 1]! + hours[middle]!) / 2;
  return {
    deliveries: volumes.total,
    incidents: incidents.length,
    perThousand: rate(incidents.length, volumes.total),
    credited,
    resolvedInTime: inTime,
    resolved,
    medianHoursToResolve: median === null ? null : Math.round(median * 10) / 10,
    byType: INCIDENT_TYPES.map((type) => {
      const t = byType.get(type)!;
      return {
        key: type,
        incidents: t.incidents,
        deliveries: volumes.total,
        perThousand: rate(t.incidents, volumes.total),
        credited: t.credited,
      };
    }),
    bySeller: ranked(bySeller, (key) => volumes.bySeller.get(key) ?? 0),
    byCourier: ranked(byCourier, (key) => volumes.byCourier.get(key) ?? 0),
  };
}

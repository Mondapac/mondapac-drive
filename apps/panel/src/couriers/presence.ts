// Pure rules of the roster: which tab shows which API query, what tag a row carries, how old a
// ping is. No React, no I/O, so they are tested on their own.

import type { CourierStatus, CourierSummary, ShiftState } from '../fleet/types.ts';
import type { RosterPresence } from './types.ts';

export const ROSTER_TABS = [
  'online',
  'busy',
  'idle',
  'offline',
  'applicants',
  'documents',
  'all',
  'accounts',
] as const;
export type RosterTab = (typeof ROSTER_TABS)[number];

export const PRESENCE_TABS = [
  'online',
  'busy',
  'idle',
  'offline',
] as const satisfies readonly RosterTab[];

export function isRosterTab(value: unknown): value is RosterTab {
  return typeof value === 'string' && (ROSTER_TABS as readonly string[]).includes(value);
}

/** The statuses the "All" tab may narrow to (the old Fleet tabs map onto them). */
export const ALL_STATUSES = ['applicant', 'active', 'suspended', 'offboarded'] as const;

/** The API query of a roster tab (without paging): presence and status as the contract names them. */
export function rosterQuery(
  tab: RosterTab,
  area: string | null,
  status: CourierStatus | null,
): URLSearchParams {
  const query = new URLSearchParams();
  const presence: RosterPresence | undefined = PRESENCE_TABS.find((id) => id === tab);
  if (presence !== undefined) {
    query.set('status', 'active');
    query.set('presence', presence);
  } else if (tab === 'applicants') {
    query.set('status', 'applicant');
  } else if (tab === 'all' && status !== null) {
    query.set('status', status);
  }
  if (area !== null) query.set('serviceArea', area);
  return query;
}

export type RowTag =
  'idle' | 'busy' | 'paused' | 'offline' | 'applicant' | 'suspended' | 'offboarded';

/** The one tag of a roster row: a standing other than active wins, then the shift. */
export function tagOf(row: Pick<CourierSummary, 'status' | 'shift' | 'activeDeliveryId'>): RowTag {
  if (row.status !== 'active') return row.status;
  if (row.shift === 'paused') return 'paused';
  if (row.shift === 'offline') return 'offline';
  return row.activeDeliveryId === null && row.shift === 'online' ? 'idle' : 'busy';
}

/** Whether an active courier counts for a presence tab (the contract's definitions). */
export function inPresence(
  row: Pick<CourierSummary, 'status' | 'shift' | 'activeDeliveryId'>,
  presence: RosterPresence,
): boolean {
  if (row.status !== 'active') return false;
  const shift: ShiftState = row.shift;
  switch (presence) {
    case 'online':
      return shift !== 'offline';
    case 'busy':
      return row.activeDeliveryId !== null;
    case 'idle':
      return shift === 'online' && row.activeDeliveryId === null;
    case 'offline':
      return shift === 'offline';
  }
}

/** Counts for the tabs from a complete read of the fleet; null when the read was not complete. */
export function tabCounts(
  rows: readonly CourierSummary[],
  complete: boolean,
): Readonly<Partial<Record<RosterTab, number>>> | null {
  if (!complete) return null;
  return {
    online: rows.filter((row) => inPresence(row, 'online')).length,
    busy: rows.filter((row) => inPresence(row, 'busy')).length,
    idle: rows.filter((row) => inPresence(row, 'idle')).length,
    offline: rows.filter((row) => inPresence(row, 'offline')).length,
    applicants: rows.filter((row) => row.status === 'applicant').length,
    documents: rows.filter((row) => row.documentsToReview > 0).length,
    all: rows.length,
  };
}

/** Whole seconds from an instant to now, never negative; null for a bad value. */
export function ageSeconds(iso: string | null | undefined, nowMs: number): number | null {
  if (iso === null || iso === undefined) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.floor((nowMs - at) / 1000));
}

export type AgeParts = {
  readonly unit: 'seconds' | 'minutes' | 'hours' | 'days';
  readonly value: number;
};

/** The coarse unit of an age: "40 s", "12 min", "3 h", "2 d". */
export function ageParts(seconds: number): AgeParts {
  if (seconds < 60) return { unit: 'seconds', value: seconds };
  if (seconds < 3600) return { unit: 'minutes', value: Math.floor(seconds / 60) };
  if (seconds < 86_400) return { unit: 'hours', value: Math.floor(seconds / 3600) };
  return { unit: 'days', value: Math.floor(seconds / 86_400) };
}

/** Email addresses typed one per line (or separated by commas or semicolons), deduplicated. */
export function parseAddresses(text: string): readonly string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const part of text.split(/[\n,;]+/)) {
    const address = part.trim();
    const key = address.toLowerCase();
    if (address === '' || seen.has(key)) continue;
    seen.add(key);
    list.push(address);
  }
  return list;
}

export const MAX_BULK_INVITES = 20;
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const looksLikeAddress = (value: string): boolean =>
  value.length <= 254 && ADDRESS.test(value);

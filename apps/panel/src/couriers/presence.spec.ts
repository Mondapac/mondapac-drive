import { describe, expect, it } from 'vitest';
import type { CourierSummary } from '../fleet/types.ts';
import { fleetRedirect } from './fleet-redirect.ts';
import {
  ageParts,
  ageSeconds,
  inPresence,
  isRosterTab,
  looksLikeAddress,
  parseAddresses,
  rosterQuery,
  tabCounts,
  tagOf,
} from './presence.ts';

const row = (over: Partial<CourierSummary> = {}): CourierSummary => ({
  id: 'c1',
  accountId: 'a1',
  activeDeliveryId: null,
  status: 'active',
  employmentType: 'employee',
  coldChainCapable: false,
  taxRegistered: true,
  serviceAreaCode: 'inner',
  shift: 'online',
  createdAt: '2026-01-01T00:00:00.000Z',
  activeVehicles: 1,
  documentsToReview: 0,
  ...over,
});

describe('roster queries', () => {
  it('asks for active couriers by presence on the four live tabs', () => {
    for (const tab of ['online', 'busy', 'idle', 'offline'] as const) {
      const query = rosterQuery(tab, null, null);
      expect(query.get('presence')).toBe(tab);
      expect(query.get('status')).toBe('active');
    }
  });

  it('asks for applicants by status, and for everyone on All unless a status narrows it', () => {
    expect(rosterQuery('applicants', null, null).toString()).toBe('status=applicant');
    expect(rosterQuery('all', null, null).toString()).toBe('');
    expect(rosterQuery('all', null, 'suspended').toString()).toBe('status=suspended');
    // A status only narrows the All tab.
    expect(rosterQuery('online', null, 'suspended').get('status')).toBe('active');
  });

  it('adds the service area to every tab', () => {
    expect(rosterQuery('idle', 'north', null).get('serviceArea')).toBe('north');
    expect(rosterQuery('all', 'north', null).toString()).toBe('serviceArea=north');
  });

  it('knows its tabs', () => {
    expect(isRosterTab('documents')).toBe(true);
    expect(isRosterTab('payouts')).toBe(false);
    expect(isRosterTab(undefined)).toBe(false);
  });
});

describe('tags and presence', () => {
  it('lets a standing other than active win, then the shift', () => {
    expect(tagOf(row({ status: 'applicant' }))).toBe('applicant');
    expect(tagOf(row({ status: 'suspended', shift: 'online' }))).toBe('suspended');
    expect(tagOf(row({ shift: 'offline' }))).toBe('offline');
    expect(tagOf(row({ shift: 'paused' }))).toBe('paused');
    expect(tagOf(row({ shift: 'online' }))).toBe('idle');
    expect(tagOf(row({ shift: 'on_delivery', activeDeliveryId: 'd1' }))).toBe('busy');
    expect(tagOf(row({ shift: 'online', activeDeliveryId: 'd1' }))).toBe('busy');
  });

  it('follows the contract: online is online, paused or on a delivery; idle has no open job', () => {
    const idle = row();
    const busy = row({ shift: 'on_delivery', activeDeliveryId: 'd1' });
    const paused = row({ shift: 'paused' });
    const off = row({ shift: 'offline' });
    expect([idle, busy, paused, off].map((r) => inPresence(r, 'online'))).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect([idle, busy, paused, off].map((r) => inPresence(r, 'idle'))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect([idle, busy, paused, off].map((r) => inPresence(r, 'busy'))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect([idle, busy, paused, off].map((r) => inPresence(r, 'offline'))).toEqual([
      false,
      false,
      false,
      true,
    ]);
    expect(inPresence(row({ status: 'suspended', shift: 'offline' }), 'offline')).toBe(false);
  });

  it('counts the tabs only from a complete read', () => {
    const rows = [
      row(),
      row({ shift: 'offline', documentsToReview: 2 }),
      row({ status: 'applicant', shift: 'offline' }),
    ];
    expect(tabCounts(rows, false)).toBeNull();
    expect(tabCounts(rows, true)).toEqual({
      online: 1,
      busy: 0,
      idle: 1,
      offline: 1,
      applicants: 1,
      documents: 1,
      all: 3,
    });
  });
});

describe('ages', () => {
  const now = Date.parse('2026-12-12T10:00:00.000Z');
  it('is whole seconds, never negative, and null for nothing or nonsense', () => {
    expect(ageSeconds('2026-12-12T09:59:20.900Z', now)).toBe(39);
    expect(ageSeconds('2026-12-12T10:05:00.000Z', now)).toBe(0);
    expect(ageSeconds(null, now)).toBeNull();
    expect(ageSeconds(undefined, now)).toBeNull();
    expect(ageSeconds('not a date', now)).toBeNull();
  });

  it('picks the coarse unit', () => {
    expect(ageParts(40)).toEqual({ unit: 'seconds', value: 40 });
    expect(ageParts(720)).toEqual({ unit: 'minutes', value: 12 });
    expect(ageParts(3 * 3600 + 5)).toEqual({ unit: 'hours', value: 3 });
    expect(ageParts(2 * 86_400)).toEqual({ unit: 'days', value: 2 });
  });
});

describe('invitation addresses', () => {
  it('reads one per line, drops blanks and repeats, and accepts commas', () => {
    expect(parseAddresses('a@x.test\n\n B@x.test ,a@X.test;c@x.test\n')).toEqual([
      'a@x.test',
      'B@x.test',
      'c@x.test',
    ]);
    expect(parseAddresses('  \n ')).toEqual([]);
  });

  it('checks the shape of an address', () => {
    expect(looksLikeAddress('ada@example.test')).toBe(true);
    expect(looksLikeAddress('ada@example')).toBe(false);
    expect(looksLikeAddress('ada example@x.test')).toBe(false);
  });
});

describe('old fleet links', () => {
  const ID = '0190A000-0000-7000-8000-000000000001';
  it('maps the old tabs onto the roster', () => {
    expect(fleetRedirect({})).toBe('/couriers?tab=applicants');
    expect(fleetRedirect({ show: 'expiring' })).toBe('/couriers?tab=documents');
    expect(fleetRedirect({ show: 'all' })).toBe('/couriers?tab=all');
    expect(fleetRedirect({ show: 'suspended' })).toBe('/couriers?tab=all&status=suspended');
    expect(fleetRedirect({ show: 'nonsense' })).toBe('/couriers?tab=applicants');
  });

  it('keeps a valid cursor, except on the documents tab', () => {
    expect(fleetRedirect({ show: 'active', after: ID })).toBe(
      `/couriers?tab=all&status=active&after=${ID.toLowerCase()}`,
    );
    expect(fleetRedirect({ after: 'x' })).toBe('/couriers?tab=applicants');
    expect(fleetRedirect({ show: 'expiring', after: ID })).toBe('/couriers?tab=documents');
  });
});

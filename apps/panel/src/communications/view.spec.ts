import { describe, expect, it } from 'vitest';
import { COMMS_PERMISSION } from './types.ts';
import { apiPathOf, durationParts, hrefOf, noteBody, tabsFor, viewOf } from './view.ts';

describe('communications views (handoff 90)', () => {
  it('opens only the tabs the keys allow', () => {
    expect(tabsFor(new Set())).toEqual([]);
    expect(tabsFor(new Set([COMMS_PERMISSION.relayManage]))).toEqual(['relays']);
    expect(viewOf({ tab: 'reports' }, ['relays'])?.tab).toBe('relays');
    expect(viewOf({}, [])).toBeNull();
  });

  it('reads the address and asks the API for the matching status', () => {
    const open = viewOf({}, ['reports', 'relays']);
    expect(open && apiPathOf(open)).toBe('communications/admin/reports?status=open&limit=50');
    const done = viewOf({ tab: 'relays', show: 'done', after: 'a b&' }, ['reports', 'relays']);
    expect(done && apiPathOf(done)).toBe(
      'communications/admin/relays?status=closed&limit=50&after=a%20b%26',
    );
    expect(hrefOf('reports')).toBe('/communications');
    expect(hrefOf('relays', true)).toBe('/communications?tab=relays&show=done');
  });

  it('splits a duration and sends a note only when written', () => {
    expect(durationParts(125)).toEqual({ minutes: 2, seconds: 5 });
    expect(noteBody('  ')).toEqual({});
    expect(noteBody(' called them ')).toEqual({ note: 'called them' });
  });
});

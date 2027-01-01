import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import {
  approve,
  categoryOf,
  effectiveFromOf,
  needsApproval,
  noteOf,
  propose,
  reject,
  timeline,
  withdraw,
  type SettingChange,
} from './change';

/** The code of the domain error the call throws, or undefined when it throws none. */
function codeOf(call: () => unknown): string | undefined {
  try {
    call();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

const NOW = Temporal.Instant.from('2026-12-13T09:00:00Z');
const ALICE = '0193obp0-0000-7000-8000-00000000000a';
const BOB = '0193obp0-0000-7000-8000-00000000000b';
let n = 0;
const id = () =>
  `0193obp0-0000-7000-8000-${String((n += 1)).padStart(12, '0')}` as Id<'SettingChange'>;

const change = (section: SettingChange['section'], effectiveFrom = NOW) =>
  propose({ id: id(), section, values: { a: 1 }, effectiveFrom, note: null, by: ALICE, now: NOW });

describe('setting changes (package 69)', () => {
  it('sorts sections into the three categories', () => {
    expect(categoryOf('rate-card')).toBe('pricing');
    expect(categoryOf('dispatch-rules')).toBe('dispatch');
    expect(categoryOf('recipient-texts')).toBe('operations');
    expect(categoryOf('service-areas')).toBe('operations');
  });

  it('holds a price change for a second admin and applies any other at once', () => {
    expect(change('rate-card')).toMatchObject({ status: 'pending', decidedBy: null });
    expect(change('dispatch-rules')).toMatchObject({
      status: 'approved',
      decidedBy: ALICE,
      decidedAt: NOW,
    });
  });

  it('never lets the proposer approve their own price change', () => {
    const pending = change('rate-card');
    expect(codeOf(() => approve(pending, ALICE, NOW, null))).toBe('settings.same-admin');
    const approved = approve(pending, BOB, NOW.add({ minutes: 1 }), 'ok');
    expect(approved).toMatchObject({ status: 'approved', decidedBy: BOB, version: 2 });
    expect(codeOf(() => approve(approved, BOB, NOW, null))).toBe('settings.change-state');
  });

  it('starts an approval that came after the proposed start at the approval', () => {
    const later = NOW.add({ hours: 2 });
    expect(approve(change('rate-card'), BOB, later, null).effectiveFrom).toEqual(later);
    const future = change('rate-card', NOW.add({ hours: 72 }));
    expect(approve(future, BOB, later, null).effectiveFrom).toEqual(NOW.add({ hours: 72 }));
  });

  it('rejects only a pending change', () => {
    expect(reject(change('rate-card'), BOB, NOW, 'too high').status).toBe('rejected');
    expect(codeOf(() => reject(change('scheduling'), BOB, NOW, null))).toBe(
      'settings.change-state',
    );
  });

  it('withdraws a pending change or one not started, never one in force', () => {
    expect(withdraw(change('rate-card'), ALICE, NOW, null).status).toBe('withdrawn');
    expect(withdraw(change('scheduling', NOW.add({ hours: 1 })), ALICE, NOW, null).status).toBe(
      'withdrawn',
    );
    expect(codeOf(() => withdraw(change('scheduling'), ALICE, NOW, null))).toBe(
      'settings.change-state',
    );
  });

  it('holds the cold-chain dispatch limit for a second admin: a dispatch page (Hassan L4)', () => {
    expect(categoryOf('cold-chain-dispatch')).toBe('dispatch');
    expect(needsApproval('cold-chain-dispatch')).toBe(true);
    expect(needsApproval('smart-dispatch')).toBe(false);
    // Automatic arrival starts the waiting fee.
    expect(needsApproval('places')).toBe(true);
    expect(categoryOf('places')).toBe('operations');
    const pending = change('cold-chain-dispatch');
    expect(pending).toMatchObject({ status: 'pending', decidedBy: null });
    expect(codeOf(() => approve(pending, ALICE, NOW, null))).toBe('settings.same-admin');
    expect(approve(pending, BOB, NOW, null)).toMatchObject({ status: 'approved', decidedBy: BOB });
  });

  it('holds the incidents limits for a second admin (handoff 92)', () => {
    expect(categoryOf('incidents')).toBe('operations');
    expect(needsApproval('incidents')).toBe(true);
  });

  it('holds recipient texts for a second admin too (Hassan M3)', () => {
    const pending = change('recipient-texts');
    expect(pending.status).toBe('pending');
    expect(codeOf(() => approve(pending, ALICE, NOW, null))).toBe('settings.same-admin');
    expect(approve(pending, BOB, NOW, null).status).toBe('approved');
    expect(codeOf(() => approve(change('scheduling'), BOB, NOW, null))).toBe(
      'settings.change-state',
    );
  });

  it('lets only the proposer withdraw a pending change, and others only reject it (Hassan L3)', () => {
    const pending = change('rate-card');
    expect(codeOf(() => withdraw(pending, BOB, NOW, null))).toBe('settings.not-proposer');
    expect(codeOf(() => reject(pending, ALICE, NOW, null))).toBe('settings.same-admin');
  });

  it('never withdraws an approved change of a two-person page, even before it starts (Hassan M1)', () => {
    const later = change('rate-card', NOW.add({ hours: 48 }));
    const approved = approve(later, BOB, NOW, null);
    expect(Temporal.Instant.compare(approved.effectiveFrom, NOW)).toBe(1);
    expect(codeOf(() => withdraw(approved, ALICE, NOW, null))).toBe('settings.change-state');
    expect(codeOf(() => withdraw(approved, BOB, NOW, null))).toBe('settings.change-state');
  });

  it('answers the change in force and those still to start', () => {
    const first = change('dispatch-rules', NOW.subtract({ hours: 1 }));
    const second = change('dispatch-rules');
    const third = change('dispatch-rules', NOW.add({ hours: 24 }));
    const pending = change('rate-card');
    const { inForce, scheduled } = timeline([third, pending, second, first], NOW);
    expect(inForce?.id).toBe(second.id);
    expect(scheduled.map((c) => c.id)).toEqual([third.id]);
    expect(timeline([], NOW).inForce).toBeNull();
  });

  it.each([
    ['Australia/Brisbane', '2026-12-14T00:00', '2026-12-13T14:00:00Z'],
    ['Pacific/Auckland', '2026-12-14T00:00', '2026-12-13T11:00:00Z'],
  ])('reads a local start in the Market zone (%s)', (zone, local, instant) => {
    expect(effectiveFromOf(local, NOW, zone)).toEqual(Temporal.Instant.from(instant));
  });

  it('starts now when no time is given and refuses the past and the far future', () => {
    expect(effectiveFromOf(undefined, NOW, 'UTC')).toEqual(NOW);
    expect(effectiveFromOf('2026-12-13T08:59:30Z', NOW, 'UTC')).toEqual(NOW);
    expect(codeOf(() => effectiveFromOf('2026-12-12T09:00:00Z', NOW, 'UTC'))).toBe(
      'settings.effective-in-past',
    );
    expect(codeOf(() => effectiveFromOf('2028-12-13T09:00:00Z', NOW, 'UTC'))).toBe(
      'settings.effective-too-far',
    );
    expect(codeOf(() => effectiveFromOf('tomorrow', NOW, 'UTC'))).toBe('validation.failed');
  });

  it('keeps a note to one line of 200 characters', () => {
    expect(noteOf('  new fares  ')).toBe('new fares');
    expect(noteOf('')).toBeNull();
    expect(() => noteOf('a\nb')).toThrow();
    expect(() => noteOf('x'.repeat(201))).toThrow();
  });
});

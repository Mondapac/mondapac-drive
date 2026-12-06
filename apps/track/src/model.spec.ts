import { describe, expect, it } from 'vitest';
import { etaWindow, isFinal, isStale, readView, timeline, TOKEN } from './model.ts';

describe('readView', () => {
  const base = { phase: 'on_the_way', supportPhone: '+61700000000' };

  it('keeps the known fields only', () => {
    expect(
      readView({
        ...base,
        reference: 'MP-1',
        courierFirstName: 'Amina',
        vehicle: 'car',
        etaSeconds: 600,
        pinDigits: 4,
        courier: { lat: -27.48, lng: 153.03, recordedAt: '2026-12-06T01:00:00Z', extra: 1 },
        courierId: 'leak',
        surname: 'leak',
      }),
    ).toEqual({
      ...base,
      reference: 'MP-1',
      courierFirstName: 'Amina',
      vehicle: 'car',
      etaSeconds: 600,
      pinDigits: 4,
      courier: { lat: -27.48, lng: 153.03, recordedAt: '2026-12-06T01:00:00Z' },
    });
  });

  it.each([
    null,
    'text',
    { phase: 'unknown', supportPhone: '+61700000000' },
    { phase: 'delivered' },
    { phase: 'delivered', supportPhone: 'javascript:alert(1)' },
  ])('refuses %j', (raw) => {
    expect(readView(raw)).toBeUndefined();
  });

  it('drops a position out of range', () => {
    expect(readView({ ...base, courier: { lat: 91, lng: 0, recordedAt: 'x' } })).toEqual(base);
  });
});

describe('timeline', () => {
  it.each([
    ['awaiting_courier', ['current', 'upcoming', 'upcoming', 'upcoming', 'upcoming']],
    ['heading_to_pickup', ['done', 'current', 'upcoming', 'upcoming', 'upcoming']],
    ['on_the_way', ['done', 'done', 'current', 'upcoming', 'upcoming']],
    ['arriving', ['done', 'done', 'done', 'current', 'upcoming']],
    ['delivered', ['done', 'done', 'done', 'done', 'done']],
  ] as const)('%s', (phase, states) => {
    expect(timeline(phase)?.map((step) => step.state)).toEqual(states);
  });

  it('has none for a delivery that was not delivered or was cancelled', () => {
    expect(timeline('not_delivered')).toBeUndefined();
    expect(timeline('cancelled')).toBeUndefined();
  });
});

describe('etaWindow', () => {
  const now = Date.UTC(2026, 11, 6, 1, 2, 0);

  it('is ten minutes wide from the estimate rounded down to five minutes', () => {
    const { from, to } = etaWindow(now, 13 * 60);
    expect(new Date(from).toISOString()).toBe('2026-12-06T01:15:00.000Z');
    expect(to - from).toBe(10 * 60_000);
  });

  it('widens for a far estimate and never starts in the past', () => {
    const far = etaWindow(now, 3600);
    expect(far.to - far.from).toBe(15 * 60_000);
    expect(etaWindow(now, 30).from).toBe(now);
  });
});

describe('rules', () => {
  it('knows the final phases', () => {
    expect(['delivered', 'not_delivered', 'cancelled'].every((p) => isFinal(p as never))).toBe(
      true,
    );
    expect(isFinal('arriving')).toBe(false);
  });

  it('calls a position stale after two minutes', () => {
    const at = '2026-12-06T01:00:00Z';
    expect(isStale(Date.parse(at) + 119_000, at)).toBe(false);
    expect(isStale(Date.parse(at) + 121_000, at)).toBe(true);
    expect(isStale(0, 'not a time')).toBe(true);
  });

  it('takes a 43-character base64url token only', () => {
    expect(TOKEN.test('A'.repeat(43))).toBe(true);
    expect(TOKEN.test('A'.repeat(42))).toBe(false);
    expect(TOKEN.test(`${'A'.repeat(42)}/`)).toBe(false);
  });
});

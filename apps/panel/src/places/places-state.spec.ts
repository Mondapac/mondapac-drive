import { describe, expect, it } from 'vitest';
import { cardsOf } from '../settings/pages.ts';
import type { SettingLeaf } from '../settings/types.ts';
import { displayOf, valueOf } from '../settings/units.ts';
import { batchesOf, parsePlaceQuery, placesApiPath, placesHref } from './query.ts';

const PATHS = [
  'autoArrival.mode',
  'autoArrival.radiusMetres',
  'autoArrival.dwellSeconds',
  'autoArrival.maxAccuracyMetres',
  'autoArrival.undoSeconds',
  'notes.enabled',
  'notes.accessCodes',
  'notes.retentionDays',
  'notes.maxLength',
  'notes.maxPerCourierPerDay',
  'notes.maxPerPlace',
  'learnedPin.enabled',
  'learnedPin.minSamples',
  'learnedPin.maxSamples',
  'learnedPin.maxShiftMetres',
  'lowConfidence.warn',
  'lowConfidence.pinGapMetres',
].map((path) => `places.${path}`);

const leaves: readonly SettingLeaf[] = PATHS.map((path) => ({
  path,
  kind: 'integer',
  value: 1,
  defaultValue: 1,
}));

describe('Settings > Places (package 94)', () => {
  it('shows every leaf of the section on one of four cards', () => {
    const cards = cardsOf('places', leaves);
    expect(cards.map((card) => card.id)).toEqual([
      'places-arrival',
      'places-notes',
      'places-pin',
      'places-warn',
    ]);
    expect(cards.flatMap((card) => card.fields.map((field) => field.path))).toEqual(PATHS);
  });

  it('offers off, shadow and on, and whole numbers for the limits', () => {
    const mode = cardsOf('places', leaves)[0]?.fields[0];
    expect(mode?.choices).toEqual(['off', 'shadow', 'on']);
    expect(displayOf('metres', 60, 'AUD')).toBe('60');
    expect(valueOf('metres', '75', 'AUD')).toBe(75);
    expect(valueOf('metres', '7.5', 'AUD')).toBeNull();
  });
});

describe('places list query', () => {
  it('trims the search and keeps the cursor in the panel URL as `after`', () => {
    const query = parsePlaceQuery({ q: '  Lane St ', after: 'abc' });
    expect(query).toEqual({ q: 'Lane St', after: 'abc' });
    expect(placesHref(query)).toBe('/places?q=Lane+St&after=abc');
    expect(placesApiPath(query)).toBe('places/admin/places?limit=50&q=Lane+St&cursor=abc');
    expect(placesHref(parsePlaceQuery({ q: ['a', 'b'] }))).toBe('/places');
  });

  it('asks about at most 100 deliveries at a time', () => {
    const ids = Array.from({ length: 230 }, (_, index) => String(index));
    expect(batchesOf(ids).map((batch) => batch.length)).toEqual([100, 100, 30]);
    expect(batchesOf([])).toEqual([]);
  });
});

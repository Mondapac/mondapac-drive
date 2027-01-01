import { geoPoint, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { placesSettings } from '../../../../test/support/places-fakes';
import { TEST_MARKETS, testMarketId } from '../../../../test/support/test-config';
import { normalisedAddress, placeIdentity } from './address';
import { geofenceFigures, sweepStep, undoUntil, type Arrival } from './arrival';
import { stopConfidence } from './confidence';
import { dwelling, isPresent, MAX_PRESENCE_GAP_SECONDS } from './geofence';
import { learnedPin } from './pin';
import { cleanText, type PinSample } from './place';

const START = Temporal.Instant.from('2026-11-02T00:00:00Z');
const HERE = geoPoint(-27.4, 153.0);
/** A point `metres` north of HERE. */
const north = (metres: number) => geoPoint(HERE.lat + metres / 111_195, HERE.lng);
const sample = (kind: PinSample['kind'], metres: number, seconds = 0, author = 'c1') => ({
  kind,
  authorAccountId: kind === 'proof' ? null : author,
  point: north(metres),
  recordedAt: START.add({ seconds }),
});

it('folds an address as the geocode cache does, and keys it with the postcode', () => {
  expect(normalisedAddress('  1  Example St, ')).toBe('1 example st');
  expect(placeIdentity('1 Example St.', ' ab1 ')).toBe('1 example st|AB1');
  expect(placeIdentity('1/23 A Rd', '1')).not.toBe(placeIdentity('1-23 A Rd', '1'));
});

it('takes a note without control characters, within the length', () => {
  expect(cleanText('  side gate\r\nbell ', 40)).toBe('side gate\nbell');
  expect(cleanText('   ', 40)).toBeNull();
  expect(cleanText('x'.repeat(41), 40)).toBeUndefined();
  expect(cleanText('a\u0000b', 40)).toBeUndefined();
  expect(cleanText('a\u202Eb', 40)).toBeUndefined();
});

describe.each(TEST_MARKETS)('places rules in %s', (code) => {
  const settings = placesSettings.get(testMarketId(code));
  const { learnedPin: pins, autoArrival: auto, lowConfidence } = settings;

  it('has a pin only from enough handovers near the geocoded point, as their median', () => {
    const near = Array.from({ length: pins.minSamples }, (_, n) => sample('proof', 10 + n, n));
    expect(learnedPin(near.slice(1), HERE, pins).pin).toBeNull();
    const far = sample('proof', pins.maxShiftMetres + 50);
    const learned = learnedPin([...near, far], HERE, pins);
    expect(learned.sampleCount).toBe(pins.minSamples);
    expect(learned.pin?.source).toBe('learned');
    expect(learned.pin!.point.lat).toBeGreaterThan(north(9).lat);
    expect(learned.pin!.point.lat).toBeLessThan(north(10 + pins.minSamples).lat);
  });

  it('counts one courier once, beside the handovers', () => {
    const proofs = Array.from({ length: pins.minSamples - 1 }, (_, n) => sample('proof', 5, n + 1));
    const twice = [sample('correction', 90, 1, 'a'), sample('correction', 92, 2, 'a')];
    expect(learnedPin(twice, HERE, pins).pin).toBeNull();
    const mixed = learnedPin([...proofs, ...twice], HERE, pins);
    expect(mixed.sampleCount).toBe(pins.minSamples);
    expect(mixed.pin?.source).toBe('learned');
  });

  it('lets two couriers decide alone, within the shift of the reference', () => {
    const proofs = Array.from({ length: pins.maxSamples + 3 }, (_, n) => sample('proof', 5, n + 1));
    const two = [sample('correction', 90, 0, 'a'), sample('correction', 90, 0, 'b')];
    expect(learnedPin([...proofs, ...two], HERE, pins)).toEqual({
      pin: { point: north(90), source: 'corrected' },
      sampleCount: 2,
    });
    const away = pins.maxShiftMetres + 50;
    const far = [sample('correction', away, 0, 'a'), sample('correction', away, 0, 'b')];
    expect(learnedPin(far, HERE, pins).pin).toBeNull();
  });

  it('has no pin while learned pins are off', () => {
    expect(learnedPin([sample('correction', 1)], HERE, { ...pins, enabled: false }).pin).toBeNull();
  });

  it('doubts a postcode-only geocode and a pin far from the booked point', () => {
    const gap = lowConfidence.pinGapMetres;
    expect(stopConfidence('postcode', HERE, null, lowConfidence).reason).toBe('postcode-only');
    expect(stopConfidence('address', HERE, north(gap + 5), lowConfidence).reason).toBe('pin-gap');
    expect(stopConfidence('address', HERE, north(gap - 5), lowConfidence).lowConfidence).toBe(
      false,
    );
    expect(stopConfidence(null, HERE, null, lowConfidence).lowConfidence).toBe(false);
    expect(
      stopConfidence('postcode', HERE, null, { ...lowConfidence, warn: false }).lowConfidence,
    ).toBe(false);
  });

  it('is present only with a fresh, accurate reading inside the radius', () => {
    const at = (metres: number, accuracy: number, age = 0) => ({
      point: north(metres),
      accuracyMetres: accuracy,
      recordedAt: START.subtract({ seconds: age }),
    });
    const inside = auto.radiusMetres - 5;
    expect(isPresent(at(inside, auto.maxAccuracyMetres), HERE, auto, START)).toBe(true);
    expect(isPresent(at(auto.radiusMetres + 5, 5), HERE, auto, START)).toBe(false);
    expect(isPresent(at(inside, auto.maxAccuracyMetres + 1), HERE, auto, START)).toBe(false);
    expect(isPresent(at(inside, 5, 61), HERE, auto, START)).toBe(false);
  });

  it('arrives after a continuous dwell of the same courier', () => {
    const first = dwelling(undefined, 'c1', START, auto.dwellSeconds);
    let state = first;
    for (let s = 10; s <= auto.dwellSeconds; s += 10) {
      state = dwelling(state, 'c1', START.add({ seconds: s }), auto.dwellSeconds);
    }
    expect(first.arrived).toBe(auto.dwellSeconds === 0);
    expect(state.arrived).toBe(true);
    const gap = START.add({ seconds: MAX_PRESENCE_GAP_SECONDS + 1 });
    expect(dwelling(first, 'c1', gap, auto.dwellSeconds).since).toEqual(gap);
    expect(dwelling(first, 'c2', START, auto.dwellSeconds).since).toEqual(START);
  });

  it('offers an undo only inside the window', () => {
    const inside = START.add({ seconds: auto.undoSeconds - 1 });
    expect(undoUntil(START, auto.undoSeconds, inside)).toEqual(
      START.add({ seconds: auto.undoSeconds }),
    );
    expect(undoUntil(START, auto.undoSeconds, START.add({ seconds: auto.undoSeconds }))).toBeNull();
  });
});

const row = (patch: Partial<Arrival>): Arrival => ({
  deliveryId: 'd' as Id<'Delivery'>,
  stop: 'pickup',
  courierId: 'c',
  mode: 'shadow',
  detectedAt: START,
  manualAt: null,
  applied: false,
  undoneAt: null,
  createdAt: START,
  ...patch,
});

it('detects once, never after an undo, and lets a manual arrival win', () => {
  expect(sweepStep(undefined, 'on', false)).toBe('detect');
  expect(sweepStep(row({}), 'shadow', false)).toBe('nothing');
  expect(sweepStep(row({}), 'on', false)).toBe('detect');
  expect(sweepStep(row({ applied: true }), 'on', false)).toBe('nothing');
  expect(sweepStep(row({ undoneAt: START }), 'on', false)).toBe('nothing');
  const manual = row({ mode: null, detectedAt: null, manualAt: START });
  expect(sweepStep(manual, 'on', false)).toBe('nothing');
  expect(sweepStep(manual, 'on', true)).toBe('detect');
  expect(sweepStep(undefined, 'on', true)).toBe('nothing');
});

it('sums up detections against manual arrivals', () => {
  const after = (seconds: number) => START.add({ seconds });
  expect(
    geofenceFigures([
      row({ manualAt: after(10) }),
      row({ manualAt: after(-30) }),
      row({ applied: true, undoneAt: after(5), mode: 'on' }),
      row({ mode: null, detectedAt: null, manualAt: after(1) }),
    ]),
  ).toEqual({
    detected: 3,
    withManual: 2,
    medianGapSeconds: 10,
    p90GapSeconds: 30,
    autoApplied: 1,
    undone: 1,
  });
});

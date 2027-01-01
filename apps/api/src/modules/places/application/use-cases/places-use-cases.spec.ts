import { geoPoint, Temporal, type GeoPoint, type Id } from '@mondapac-drive/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import {
  fakeAccessCodes,
  FakeCourierTracking,
  FakeDeliveryStops,
  InMemoryPlacesRepository,
  placeIds,
  placeKeys,
  placesSettings,
  placesUnitOfWork,
  withSettings,
} from '../../../../../test/support/places-fakes';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS, testMarketId } from '../../../../../test/support/test-config';
import { newClock } from '../../../../../test/support/tracking-markets';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { PlacesSettings } from '../../domain/settings';
import type { JobStops } from '../ports';
import { ForgetPin, HidePlaceNote, ListPlaces, ViewPlace } from './admin-places.use-case';
import { SweepArrivals } from './arrival-sweep.use-case';
import {
  AddStopNote,
  CorrectStopPin,
  RevealAccessCode,
  UndoStopArrival,
  ViewStopPlace,
} from './courier-stop.use-case';
import { LearnFromHandover, RecordManualArrival } from './learn.use-case';
import { PurgePlaceData } from './purge.use-case';

const PICKUP = geoPoint(-27.4, 153.0);
const DROPOFF = geoPoint(-27.5, 153.05);
const north = (from: GeoPoint, metres: number) => geoPoint(from.lat + metres / 111_195, from.lng);
const id = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const DROPOFF_NEAR = (spot: GeoPoint) => ({ lat: spot.lat, lng: spot.lng });
const DELIVERY = id(0xd1) as Id<'Delivery'>;
const COURIER = id(0xc1);

describe.each(TEST_MARKETS)('places use cases in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const defaults = placesSettings.get(testMarketId(code));
  const system = testCallContext(market, 'system', 'places-system-0001');
  const person = (population: 'courier' | 'admin', accountId: string) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: accountId as never,
        sessionId: id(0x999) as never,
        merchantId: null,
      }),
      `places-${population}-0001`,
    );
  const courier = person('courier', COURIER);
  const admin = person('admin', id(0xa1));

  function setup(patch: Parameters<typeof withSettings>[1] = {}) {
    const clock = newClock();
    const places = new InMemoryPlacesRepository();
    const deliveries = new FakeDeliveryStops(clock);
    const tracking = new FakeCourierTracking();
    const audits: string[] = [];
    const audit: AuditWriter = {
      record: (_context, entry) => {
        audits.push(entry.action);
        return Promise.resolve();
      },
    };
    let current: PlacesSettings = withSettings(defaults, patch);
    const deps = {
      places,
      keys: placeKeys,
      deliveries,
      settings: { get: () => current },
      unitOfWork: placesUnitOfWork(),
      clock,
      ids: placeIds(),
      codes: fakeAccessCodes,
      tracking,
      audit,
    };
    const stop = (point: GeoPoint) => ({
      address: '1 Example St',
      postcode: 'A1',
      point,
      geocodePrecision: 'address' as const,
    });
    const job: JobStops = {
      status: 'ASSIGNED',
      courierId: COURIER,
      pickup: { ...stop(PICKUP), address: '9 Shop Rd' },
      dropoff: stop(DROPOFF),
      arrivals: { pickup: null, dropoff: null },
    };
    deliveries.jobs.set(DELIVERY, job);
    const gate = openGate();
    return {
      clock,
      places,
      deliveries,
      tracking,
      audits,
      set: (next: Parameters<typeof withSettings>[1]) => {
        current = withSettings(current, next);
      },
      view: new ViewStopPlace(gate, deps),
      reveal: new RevealAccessCode(gate, deps),
      /** The courier is here, as tracking last heard. */
      standAt: (point: GeoPoint, accuracyMetres = 5) => {
        tracking.own = { point, accuracyMetres, recordedAt: clock.now() };
      },
      /** Moves the job to another status. */
      status: (status: string) => {
        deliveries.jobs.set(DELIVERY, { ...deliveries.jobs.get(DELIVERY)!, status });
      },
      note: new AddStopNote(gate, deps),
      pin: new CorrectStopPin(gate, deps),
      undo: new UndoStopArrival(gate, deps),
      sweep: new SweepArrivals(gate, deps),
      learn: new LearnFromHandover(gate, deps),
      manual: new RecordManualArrival(gate, deps),
      purge: new PurgePlaceData(gate, deps),
      list: new ListPlaces(gate, deps),
      detail: new ViewPlace(gate, deps),
      hide: new HidePlaceNote(gate, deps),
      forget: new ForgetPin(gate, deps),
    };
  }

  type Setup = ReturnType<typeof setup>;
  const dropoff = { deliveryId: DELIVERY, stop: 'dropoff' as const };
  const pickup = { deliveryId: DELIVERY, stop: 'pickup' as const };
  const value = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };

  /** The courier stands `metres` from the pickup; one sweep. */
  async function tick(s: Setup, metres = 5) {
    const job = s.deliveries.jobs.get(DELIVERY)!;
    s.tracking.present = [
      {
        deliveryId: DELIVERY,
        courierId: COURIER,
        stop: 'pickup',
        arrived: job.status === 'AT_PICKUP',
        stopPoint: PICKUP,
        position: { point: north(PICKUP, metres), accuracyMetres: 5, recordedAt: s.clock.now() },
      },
    ];
    return value(await s.sweep.execute(system, {}));
  }
  async function dwell(s: Setup) {
    await tick(s);
    for (let t = 0; t <= defaults.autoArrival.dwellSeconds; t += 10) {
      s.clock.advance(Temporal.Duration.from({ seconds: 10 }));
      await tick(s);
    }
  }
  const arrivalRows = (s: Setup) => [...s.places.arrivals.values()];
  const event = (n: number) => ({ eventId: id(n), subscriber: 'places.test' }) as never;

  it("refuses another courier's delivery and one that is gone", async () => {
    const s = setup();
    const other = person('courier', id(0xc2));
    for (const result of [
      await s.view.execute(other, dropoff),
      await s.note.execute(other, { ...dropoff, body: 'x' }),
      await s.pin.execute(other, dropoff),
      await s.reveal.execute(other, dropoff),
      await s.undo.execute(other, dropoff),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'delivery.not-found' } });
    }
  });

  it('answers no place when nothing is known', async () => {
    const s = setup();
    expect(value(await s.view.execute(courier, dropoff))).toMatchObject({
      place: null,
      lowConfidence: false,
      maxNoteLength: defaults.notes.maxLength,
      autoArrival: { mode: defaults.autoArrival.mode, arrivedAt: null, undoUntil: null },
    });
  });

  it('keeps a note, the entrance and a sealed gate code, and clears with null', async () => {
    const s = setup();
    const saved = value(
      await s.note.execute(courier, {
        ...dropoff,
        body: 'Dog in yard',
        entrance: 'Side gate',
        accessCode: '1234#',
      }),
    );
    expect(saved.place).toMatchObject({
      entrance: 'Side gate',
      parking: null,
      hasAccessCode: true,
      notes: [{ body: 'Dog in yard', mine: true }],
    });
    const stored = [...s.places.places.values()][0]!;
    expect(stored.accessCodeSealed).not.toBe('1234#');
    expect(JSON.stringify(saved)).not.toContain('1234#');
    expect(await s.reveal.execute(courier, dropoff)).toMatchObject({
      error: { code: 'places.not-current-stop' },
    });
    s.status('PICKED_UP');
    expect(value(await s.reveal.execute(courier, dropoff))).toEqual({ accessCode: '1234#' });
    expect(s.audits).toEqual(['places.place.changed', 'places.access-code.revealed']);
    const cleared = value(await s.note.execute(courier, { ...dropoff, accessCode: null }));
    expect(cleared.place).toMatchObject({ hasAccessCode: false, entrance: 'Side gate' });
    expect([...s.places.revisions.values()]).toHaveLength(2);
    expect(value(await s.reveal.execute(courier, dropoff))).toEqual({ accessCode: null });
  });

  it('refuses notes and codes while they are off, and shows none', async () => {
    const s = setup();
    await s.note.execute(courier, { ...dropoff, accessCode: '99', body: 'hi' });
    s.set({ notes: { accessCodes: false } });
    expect(await s.note.execute(courier, { ...dropoff, accessCode: '1' })).toMatchObject({
      error: { code: 'places.access-codes-disabled' },
    });
    expect(value(await s.view.execute(courier, dropoff)).place?.hasAccessCode).toBe(false);
    s.status('PICKED_UP');
    expect(value(await s.reveal.execute(courier, dropoff))).toEqual({ accessCode: null });
    s.set({ notes: { enabled: false } });
    expect(await s.note.execute(courier, { ...dropoff, body: 'x' })).toMatchObject({
      error: { code: 'places.notes-disabled' },
    });
    expect(value(await s.view.execute(courier, dropoff)).place).toBeNull();
  });

  it('refuses text over the length', async () => {
    const s = setup();
    const body = 'x'.repeat(defaults.notes.maxLength + 1);
    expect(await s.note.execute(courier, { ...dropoff, body })).toMatchObject({
      error: { code: 'places.text-invalid' },
    });
  });

  it('limits notes per courier per day and keeps only the newest of a place', async () => {
    const s = setup({ notes: { maxPerCourierPerDay: 2, maxPerPlace: 3 } });
    const write = (body: string) => s.note.execute(courier, { ...dropoff, body });
    value(await write('1'));
    value(await write('2'));
    expect(await write('3')).toMatchObject({ error: { code: 'places.note-limit' } });
    value(await s.note.execute(courier, { ...dropoff, parking: 'Rear' }));
    s.clock.advance(Temporal.Duration.from({ hours: 25 }));
    value(await write('3'));
    value(await write('4'));
    expect([...s.places.notes.values()].map((note) => note.body).sort()).toEqual(['2', '3', '4']);
  });

  it("takes a correction only from the courier's own fresh position at the current stop", async () => {
    const s = setup({ learnedPin: { minSamples: 1 } });
    const spot = north(DROPOFF, defaults.lowConfidence.pinGapMetres + 20);
    const refused = async (code: string, input: object = {}) =>
      expect(await s.pin.execute(courier, { ...dropoff, ...input })).toMatchObject({
        error: { code },
      });
    await refused('places.not-current-stop');
    s.status('PICKED_UP');
    await refused('places.position-unknown');
    s.standAt(spot, defaults.autoArrival.maxAccuracyMetres + 1);
    await refused('places.pin-inaccurate');
    s.standAt(north(DROPOFF, defaults.learnedPin.maxShiftMetres + 50));
    await refused('places.pin-too-far');
    s.standAt(spot);
    const elsewhere = north(spot, defaults.autoArrival.radiusMetres + 20);
    await refused('places.pin-position-mismatch', { lat: elsewhere.lat, lng: elsewhere.lng });
    s.clock.advance(Temporal.Duration.from({ seconds: 61 }));
    await refused('places.position-unknown');
    s.standAt(spot);
    expect(
      value(await s.pin.execute(courier, { ...dropoff, ...DROPOFF_NEAR(spot) })),
    ).toMatchObject({ place: { pin: { lat: spot.lat } }, lowConfidence: true });
  });

  it('learns the pin from handovers, once per event, not from a far or vague reading', async () => {
    const s = setup();
    const input = (n: number) => ({
      delivery: event(n),
      deliveryId: DELIVERY,
      courierId: COURIER,
      stop: 'dropoff' as const,
      at: s.clock.now(),
    });
    s.tracking.past = { point: north(DROPOFF, 20), accuracyMetres: 5 };
    for (let n = 1; n <= defaults.learnedPin.minSamples; n += 1) {
      await s.learn.execute(system, input(n));
      await s.learn.execute(system, input(n));
    }
    expect([...s.places.places.values()][0]).toMatchObject({
      sampleCount: defaults.learnedPin.minSamples,
      pin: { source: 'learned' },
    });
    expect([...s.places.samples.values()].every((x) => x.authorAccountId === null)).toBe(true);
    s.tracking.past = {
      point: north(DROPOFF, defaults.learnedPin.maxShiftMetres + 10),
      accuracyMetres: 5,
    };
    expect(value(await s.learn.execute(system, input(90)))).toBe(false);
    s.tracking.past = {
      point: DROPOFF,
      accuracyMetres: defaults.autoArrival.maxAccuracyMetres + 1,
    };
    expect(value(await s.learn.execute(system, input(91)))).toBe(false);
  });

  it('does nothing while automatic arrival is off', async () => {
    const s = setup({ autoArrival: { mode: 'off' } });
    await dwell(s);
    expect(arrivalRows(s)).toEqual([]);
  });

  it('only records in shadow mode, once, and compares with the manual arrival', async () => {
    const s = setup({ autoArrival: { mode: 'shadow' } });
    await dwell(s);
    await tick(s);
    expect(s.deliveries.recorded).toEqual([]);
    expect(arrivalRows(s)).toMatchObject([{ mode: 'shadow', applied: false, manualAt: null }]);
    const job = s.deliveries.jobs.get(DELIVERY)!;
    s.deliveries.jobs.set(DELIVERY, {
      ...job,
      status: 'AT_PICKUP',
      arrivals: { pickup: { at: s.clock.now(), automatic: false }, dropoff: null },
    });
    await s.manual.execute(system, {
      delivery: event(5),
      deliveryId: DELIVERY,
      courierId: COURIER,
      stop: 'pickup',
      at: s.clock.now(),
    });
    expect(arrivalRows(s)[0]!.manualAt).toEqual(s.clock.now());
  });

  it('needs the courier to stay: leaving starts the dwell again', async () => {
    const s = setup({ autoArrival: { mode: 'on', dwellSeconds: 30 } });
    await tick(s);
    s.clock.advance(Temporal.Duration.from({ seconds: 20 }));
    await tick(s);
    s.clock.advance(Temporal.Duration.from({ seconds: 10 }));
    await tick(s, defaults.autoArrival.radiusMetres + 20);
    s.clock.advance(Temporal.Duration.from({ seconds: 10 }));
    await tick(s);
    expect(s.deliveries.recorded).toEqual([]);
  });

  it('records the arrival in on mode, lets the courier undo it, and never records it again', async () => {
    const s = setup({ autoArrival: { mode: 'on', undoSeconds: 120 } });
    await dwell(s);
    expect(s.deliveries.recorded).toEqual([`${DELIVERY}:pickup`]);
    expect(arrivalRows(s)).toMatchObject([{ mode: 'on', applied: true }]);
    const seen = value(await s.view.execute(courier, pickup));
    expect(seen.autoArrival.arrivedAt).not.toBeNull();
    expect(seen.autoArrival.undoUntil).not.toBeNull();
    const undone = value(await s.undo.execute(courier, pickup));
    expect(undone.autoArrival.arrivedAt).toBeNull();
    expect(arrivalRows(s)[0]!.undoneAt).not.toBeNull();
    await dwell(s);
    expect(s.deliveries.recorded).toHaveLength(1);
    expect(await s.undo.execute(courier, pickup)).toMatchObject({
      error: { code: 'places.nothing-to-undo' },
    });
  });

  it('refuses an undo after the window', async () => {
    const s = setup({ autoArrival: { mode: 'on', undoSeconds: 30 } });
    await dwell(s);
    s.clock.advance(Temporal.Duration.from({ seconds: 31 }));
    expect(await s.undo.execute(courier, pickup)).toMatchObject({
      error: { code: 'places.undo-expired' },
    });
  });

  it('judges presence at the learned pin when there is one', async () => {
    const s = setup({
      autoArrival: { mode: 'on', radiusMetres: 20 },
      learnedPin: { minSamples: 1 },
    });
    s.standAt(north(PICKUP, 100));
    value(await s.pin.execute(courier, pickup));
    await dwell(s);
    expect(s.deliveries.recorded).toEqual([]);
    for (let t = 0; t <= defaults.autoArrival.dwellSeconds + 10; t += 10) {
      s.clock.advance(Temporal.Duration.from({ seconds: 10 }));
      await tick(s, 100);
    }
    expect(s.deliveries.recorded).toHaveLength(1);
  });

  it('lets an admin list, hide a note and forget the pin, without ever reading the code', async () => {
    const s = setup();
    await s.note.execute(courier, { ...dropoff, body: 'note', accessCode: '4321' });
    s.status('PICKED_UP');
    s.standAt(DROPOFF);
    value(await s.pin.execute(courier, dropoff));
    const listed = value(await s.list.execute(admin, { limit: 10 }));
    expect(listed.items).toMatchObject([{ hasAccessCode: true, noteCount: 1, sampleCount: 1 }]);
    expect(JSON.stringify(listed)).not.toContain('4321');
    const placeId = listed.items[0]!.id as Id<'Place'>;
    const detail = value(await s.detail.execute(admin, { placeId }));
    expect(JSON.stringify(detail)).not.toContain('4321');
    expect(detail.notes[0]!.authorAccountId).toBe(COURIER);
    expect(detail.corrections).toMatchObject([{ authorAccountId: COURIER }]);
    const noteId = detail.notes[0]!.id as Id<'PlaceNote'>;
    value(await s.hide.execute(admin, { placeId, noteId }));
    value(await s.forget.execute(admin, { placeId }));
    expect(value(await s.view.execute(courier, dropoff)).place).toMatchObject({
      pin: null,
      notes: [],
    });
    expect(s.audits).toEqual([
      'places.place.changed',
      'places.note.hidden',
      'places.pin.forgotten',
    ]);
    expect(await s.list.execute(courier, { limit: 10 })).toMatchObject({
      error: { code: 'access.denied' },
    });
  });

  it('purges notes past the retention', async () => {
    const s = setup();
    await s.note.execute(courier, { ...dropoff, body: 'old' });
    s.clock.advance(Temporal.Duration.from({ hours: defaults.notes.retentionDays * 24 + 1 }));
    expect(value(await s.purge.execute(system, {}))).toMatchObject({ notes: 1 });
    expect(s.places.notes.size).toBe(0);
  });

  it('clears a pin whose samples have all been purged', async () => {
    const s = setup({ learnedPin: { minSamples: 1 } });
    s.status('PICKED_UP');
    s.standAt(DROPOFF);
    value(await s.pin.execute(courier, dropoff));
    s.clock.advance(Temporal.Duration.from({ hours: defaults.notes.retentionDays * 24 + 1 }));
    expect(value(await s.purge.execute(system, {}))).toMatchObject({ samples: 1 });
    expect([...s.places.places.values()][0]).toMatchObject({ pin: null, sampleCount: 0 });
  });

  it('runs the sweep, learning and purge for the system only', async () => {
    const s = setup();
    await expectSystemOnly(code, (context) => s.sweep.execute(context, {}));
    await expectSystemOnly(code, (context) => s.purge.execute(context, {}));
  });
});

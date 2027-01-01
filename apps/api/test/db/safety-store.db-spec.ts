import { randomUUID } from 'node:crypto';
import { ok, Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import {
  newAlert,
  newCheckIn,
  newZone,
  resolved,
  type SafetyReport,
} from '../../src/modules/safety/domain/records';
import { PrismaSafetyStore } from '../../src/modules/safety/infrastructure/prisma-safety.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The safety store on PostgreSQL (package 91), for both Market fixtures as the application role:
// alerts round-trip under the version check and resolving drops the shared position; one
// position and one contact a courier, positions purged past the cutoff; avoids and flags read by
// service area; zones in force; and no Market sees another's rows.

const at = Temporal.Instant.from('2026-12-31T02:00:00Z');
const point = { lat: -27.5, lng: 153.0 };

describe('safety store (database integration)', () => {
  let db: Persistence;
  let store: PrismaSafetyStore;

  beforeAll(() => {
    db = createPersistence();
    store = new PrismaSafetyStore(db.service);
  });

  afterAll(async () => {
    await db.close();
  });

  const inUnit = <T>(market: MarketContext, work: () => Promise<T>, readOnly = false) =>
    db.unitOfWork
      .run(market, async () => ok(await work()), readOnly ? { readOnly: true } : {})
      .then((result) => (result.ok ? result.value : Promise.reject(new Error('err'))));

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));

    it('keeps an alert under the version check, drops its position when resolved, and isolates Markets', async () => {
      const courierId = randomUUID();
      const alert = newAlert({
        id: randomUUID(),
        kind: 'emergency',
        courierId,
        deliveryId: randomUUID(),
        now: at,
        point: { ...point, accuracyMetres: 12, at },
      });
      await inUnit(market, () => store.insertAlert(market, alert));
      expect(await inUnit(market, () => store.findAlert(market, alert.id), true)).toEqual(alert);
      expect(await inUnit(other, () => store.findAlert(other, alert.id), true)).toBeUndefined();
      expect(await inUnit(market, () => store.activeAlertsOf(market, courierId), true)).toEqual([
        alert,
      ]);
      expect(await inUnit(market, () => store.unnotified(market, 50), true)).toContainEqual(alert);

      const closed = resolved(alert, randomUUID(), 'Called, all fine', at.add({ minutes: 5 }));
      expect(await inUnit(market, () => store.updateAlert(market, closed))).toBe(true);
      expect(await inUnit(market, () => store.updateAlert(market, closed))).toBe(false);
      const stored = await inUnit(market, () => store.findAlert(market, alert.id), true);
      expect(stored).toMatchObject({ status: 'resolved', lastPoint: null });
      expect(await inUnit(market, () => store.activeAlertsOf(market, courierId), true)).toEqual([]);
    });

    it('keeps one position and one contact a courier, and purges old positions', async () => {
      const courierId = randomUUID();
      const position = {
        courierId,
        deliveryId: randomUUID(),
        point,
        accuracyMetres: 8,
        recordedAt: at,
        anchor: point,
        stillSince: at,
        stops: [{ lat: -27.47, lng: 153.02 }],
        longStopAt: null,
      };
      await inUnit(market, () => store.savePosition(market, position));
      const later = { ...position, recordedAt: at.add({ minutes: 1 }) };
      await inUnit(market, () => store.savePosition(market, later));
      expect(await inUnit(market, () => store.findPosition(market, courierId), true)).toEqual(
        later,
      );
      expect(await inUnit(other, () => store.findPosition(other, courierId), true)).toBeUndefined();
      expect(
        (await inUnit(market, () => store.positionsOnJob(market, at, 500), true)).map(
          (row) => row.courierId,
        ),
      ).toContain(courierId);

      const contact = {
        courierId,
        name: 'Sam',
        phone: '+61400000000',
        relation: null,
        updatedAt: at,
      };
      await inUnit(market, () => store.saveContact(market, contact));
      await inUnit(market, () => store.saveContact(market, { ...contact, name: 'Alex' }));
      expect(await inUnit(market, () => store.findContact(market, courierId), true)).toMatchObject({
        name: 'Alex',
      });
      expect(await inUnit(market, () => store.deleteContact(market, courierId))).toBe(true);
      expect(
        await inUnit(market, () => store.findContact(market, courierId), true),
      ).toBeUndefined();

      expect(
        await inUnit(market, () => store.purgePositions(market, at.add({ hours: 1 }))),
      ).toBeGreaterThanOrEqual(1);
      expect(
        await inUnit(market, () => store.findPosition(market, courierId), true),
      ).toBeUndefined();
    });

    it('reads avoids and flagged places by service area, and zones in force', async () => {
      const courierId = randomUUID();
      const area = `AREA-${randomUUID().slice(0, 8)}`;
      const report: SafetyReport = {
        id: randomUUID(),
        courierId,
        deliveryId: randomUUID(),
        kind: 'aggressive-person',
        stop: 'dropoff',
        note: null,
        address: '2 Drop St',
        place: 'Dropton 4001',
        serviceAreaCode: area,
        point,
        avoidUntil: at.add({ hours: 24 }),
        status: 'new',
        flaggedUntil: null,
        createdAt: at,
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        version: 1,
      };
      await inUnit(market, () => store.insertReport(market, report));
      expect(await inUnit(market, () => store.placesIn(market, area, at), true)).toEqual([report]);
      expect(await inUnit(other, () => store.placesIn(other, area, at), true)).toEqual([]);
      expect(await inUnit(market, () => store.avoidsOf(market, courierId, at), true)).toEqual([
        report,
      ]);
      expect(
        await inUnit(market, () => store.placesIn(market, area, at.add({ hours: 25 })), true),
      ).toEqual([]);

      const zone = newZone({
        id: randomUUID(),
        serviceAreaCode: null,
        center: point,
        radiusMetres: 400,
        reason: 'Flooding',
        until: at.add({ hours: 6 }),
        by: randomUUID(),
        now: at,
        maxHours: 72,
        areas: [area],
      });
      await inUnit(market, () => store.insertZone(market, zone));
      const inForce = await inUnit(market, () => store.listZones(market, true, at, 200), true);
      expect(inForce.map((row) => row.id)).toContain(zone.id);
      const lapsed = await inUnit(
        market,
        () => store.listZones(market, true, at.add({ hours: 7 }), 200),
        true,
      );
      expect(lapsed.map((row) => row.id)).not.toContain(zone.id);

      const checkIn = newCheckIn({
        id: randomUUID(),
        courierId,
        deliveryId: report.deliveryId,
        reason: 'night',
        intervalMinutes: 15,
        now: at,
      });
      await inUnit(market, () => store.insertCheckIn(market, checkIn));
      expect(await inUnit(market, () => store.activeCheckInOf(market, courierId), true)).toEqual(
        checkIn,
      );
      const overdue = await inUnit(
        market,
        () => store.overdueCheckIns(market, at.add({ minutes: 20 }), 500),
        true,
      );
      expect(overdue.map((row) => row.id)).toContain(checkIn.id);

      const summary = await inUnit(market, () => store.summary(market, at, at), true);
      expect(summary.newReports).toBeGreaterThanOrEqual(1);
      expect(summary.activeZones).toBeGreaterThanOrEqual(1);
    });
  });
});

import { Temporal } from '@mondapac-drive/shared-kernel';
import { incidentReport, type CountedIncident } from './report';

const AT = Temporal.Instant.from('2027-01-02T00:00:00Z');

const incident = (over: Partial<CountedIncident>): CountedIncident => ({
  type: 'damaged',
  sellerName: 'Shop A',
  courierId: 'c-1',
  status: 'open',
  resolution: null,
  creditApproved: 0n,
  reportedAt: AT,
  resolvedAt: null,
  dueAt: AT.add({ hours: 24 }),
  ...over,
});

describe('the incidents report (handoff 92)', () => {
  it('counts incidents per 1000 deliveries by type, seller and courier', () => {
    const report = incidentReport(
      [
        incident({
          creditApproved: 500n,
          status: 'resolved',
          resolution: 'credit',
          resolvedAt: AT.add({ hours: 2 }),
        }),
        incident({
          type: 'late',
          sellerName: ' shop a',
          courierId: 'c-2',
          resolvedAt: AT.add({ hours: 30 }),
        }),
        incident({ sellerName: 'Shop B', courierId: null }),
      ],
      {
        total: 2000,
        bySeller: new Map([
          ['shop a', 1000],
          ['shop b', 100],
        ]),
        byCourier: new Map([['c-1', 400]]),
      },
    );
    expect(report).toMatchObject({
      incidents: 3,
      deliveries: 2000,
      perThousand: 1.5,
      credited: 500n,
    });
    expect(report.resolved).toBe(2);
    expect(report.resolvedInTime).toBe(1);
    expect(report.medianHoursToResolve).toBe(16);
    expect(report.byType.find((row) => row.key === 'damaged')).toMatchObject({
      incidents: 2,
      perThousand: 1,
    });
    expect(report.byType).toHaveLength(9);
    expect(report.bySeller.map((row) => [row.key, row.perThousand])).toEqual([
      ['shop b', 10],
      ['shop a', 2],
    ]);
    // A courier without counted deliveries sorts first, its rate unknown.
    expect(report.byCourier.map((row) => [row.key, row.perThousand])).toEqual([
      ['c-2', null],
      ['c-1', 2.5],
    ]);
  });

  it('answers no rate without deliveries', () => {
    const report = incidentReport([], { total: 0, bySeller: new Map(), byCourier: new Map() });
    expect(report).toMatchObject({ incidents: 0, perThousand: null, medianHoursToResolve: null });
  });
});

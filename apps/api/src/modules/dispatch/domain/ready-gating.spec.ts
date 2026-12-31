import { Temporal, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import {
  AU,
  dispatchSettings,
  requirements,
  stops,
  ZZ,
} from '../../../../test/support/dispatch-markets';
import { isHeldForReady, openDispatchJob, releaseOnReady, sweep } from './dispatch-job';

// Package 101: ready gating holds an on-demand job until the order is about to be ready; the
// seller's ready signal releases it at once.

const now = Temporal.Instant.from('2026-11-02T08:00:00Z');
const deliveryId = '0190a000-0000-7000-8000-0000000000d2' as Id<'Delivery'>;
const jobId = '0190a000-0000-7000-8000-0000000000a2' as Id<'DispatchJob'>;

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('ready gating of a dispatch job in %s', (_name, market: MarketId) => {
  const settings = dispatchSettings.get(market);
  const open = (notBefore?: Temporal.Instant, windowStart?: Temporal.Instant) =>
    openDispatchJob(
      {
        id: jobId,
        marketId: market,
        deliveryId,
        requirements: requirements(),
        stops: stops(),
        deliveryVersion: 1,
        ...(notBefore === undefined ? {} : { notBefore }),
        ...(windowStart === undefined
          ? {}
          : { windowStart, windowEnd: windowStart.add({ hours: 2 }) }),
      },
      now,
      settings,
    );

  it('waits until the ready time less the lead, without a plan, and the sweep leaves it', () => {
    const later = now.add({ minutes: 12 });
    const job = open(later);
    expect(job.status).toBe('WAITING');
    expect(job.opensAt.toString()).toBe(later.toString());
    expect(job.plan).toBeUndefined();
    expect(job.stops).toBeUndefined();
    expect(isHeldForReady(job, now)).toBe(true);
    expect(sweep(job, now.add({ minutes: 5 }), settings).changed).toBe(false);
    const due = sweep(job, later, settings);
    expect(due.opened).toBe(true);
    expect(due.waveDue).toBe(true);
  });

  it('offers at once when the hold has passed', () => {
    const job = open(now.subtract({ minutes: 1 }));
    expect(job.status).toBe('OFFERING');
    expect(isHeldForReady(job, now)).toBe(false);
  });

  it('a ready signal opens a held job now; any other job is unchanged', () => {
    const held = open(now.add({ minutes: 20 }));
    const signalAt = now.add({ minutes: 3 });
    const released = releaseOnReady(held, signalAt);
    expect(released?.opensAt.toString()).toBe(signalAt.toString());
    expect(released?.nextActionAt?.toString()).toBe(signalAt.toString());
    expect(released?.version).toBe(held.version + 1);
    expect(sweep(released!, signalAt, settings).waveDue).toBe(true);

    expect(releaseOnReady(open(), now)).toBeUndefined();
    // A scheduled job waits for its window and keeps its plan: never released by a signal.
    const scheduled = open(undefined, now.add({ hours: 24 }));
    expect(scheduled.status).toBe('WAITING');
    expect(releaseOnReady(scheduled, now)).toBeUndefined();
  });
});

import { Temporal, uuidV7, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import {
  AU,
  courierId,
  dispatchSettings,
  requirements,
  stops,
  ZZ,
} from '../../../../test/support/dispatch-markets';
import {
  answerOffer,
  assignManually,
  cancelJob,
  followedDeliveryVersion,
  offerOf,
  openDispatchJob,
  openEarly,
  openOfferOf,
  pendingOffers,
  recordAssignment,
  redispatch,
  restartOffering,
  sendWave,
  sweep,
  assignDirectly,
  declineDirectAssignment,
  holdWithSuggestion,
  isParked,
  setManualOnly,
  withShadow,
  type DispatchJob,
} from './dispatch-job';
import type { Suggestion } from './smart-dispatch';
import { DispatchDomainError } from './errors';
import type { RankedCandidate } from './matching';

const now = Temporal.Instant.from('2026-11-02T08:00:00Z');
const deliveryId = '0190a000-0000-7000-8000-0000000000d1' as Id<'Delivery'>;
const jobId = '0190a000-0000-7000-8000-0000000000a1' as Id<'DispatchJob'>;

let offerCounter = 0;
const nextOfferId = (): Id<'DispatchOffer'> => {
  offerCounter += 1;
  const bytes = new Uint8Array(10);
  bytes[9] = offerCounter;
  bytes[8] = 0xff;
  return uuidV7(1_800_000_000_000, bytes) as Id<'DispatchOffer'>;
};

const candidates = (...ns: number[]): RankedCandidate[] =>
  ns.map((n) => ({ courierId: courierId(n), vehicle: 'car', distanceMetres: 100 * n }));

/** The code of the domain rule `act` breaks, or undefined when it breaks none. */
function codeOf(act: () => unknown): string | undefined {
  try {
    act();
  } catch (error) {
    if (error instanceof DispatchDomainError) return error.code;
    throw error;
  }
  return undefined;
}

const types = (events: readonly { readonly type: string }[]) => events.map((e) => e.type);

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('a dispatch job in %s', (_name, market: MarketId) => {
  const settings = dispatchSettings.get(market);
  const timeout = { seconds: settings.offerTimeoutSeconds };

  function open(windowStart?: Temporal.Instant): DispatchJob {
    return openDispatchJob(
      {
        id: jobId,
        marketId: market,
        deliveryId,
        requirements: requirements(),
        stops: stops(),
        deliveryVersion: 1,
        ...(windowStart === undefined ? {} : { windowStart }),
      },
      now,
      settings,
    );
  }

  /** The id of the offer `job` holds for courier `n`. */
  function offerTo(job: DispatchJob, n: number): Id<'DispatchOffer'> {
    const offer = job.offers.find((o) => o.courierId === courierId(n));
    if (offer === undefined) throw new Error(`no offer to courier ${n}`);
    return offer.id;
  }

  /** An on-demand job with its first wave out to the given couriers. */
  function offered(...ns: number[]): DispatchJob {
    const swept = sweep(open(), now, settings);
    expect(swept.waveDue).toBe(true);
    return sendWave(swept.job, candidates(...ns), now, settings, nextOfferId).job;
  }

  describe('opening', () => {
    it('offers an on-demand delivery at once', () => {
      const job = open();

      expect(job).toMatchObject({ status: 'OFFERING', opensAt: now, nextActionAt: now, round: 0 });
      expect(sweep(job, now, settings)).toMatchObject({ waveDue: true, changed: false });
    });

    it("opens a scheduled delivery the Market's lead time before its window", () => {
      const windowStart = now.add({ hours: 3 });
      const opensAt = windowStart.subtract({ minutes: settings.scheduledLeadMinutes });
      const job = open(windowStart);

      expect(job).toMatchObject({ status: 'WAITING', opensAt });
      expect(sweep(job, opensAt.subtract({ seconds: 1 }), settings).changed).toBe(false);

      const swept = sweep(job, opensAt, settings);
      expect(swept).toMatchObject({ opened: true, waveDue: true, changed: true });
      expect(swept.job.status).toBe('OFFERING');
    });

    it('opens at once when the window starts within the lead time', () => {
      const job = open(now.add({ minutes: settings.scheduledLeadMinutes - 1 }));

      expect(job.status).toBe('OFFERING');
    });
  });

  describe('waves and the accept timeout', () => {
    it(`sends ${settings.waveSize} offer(s) per wave, each expiring after the Market's timeout`, () => {
      const swept = sweep(open(), now, settings);
      const wave = sendWave(swept.job, candidates(1, 2, 3), now, settings, nextOfferId);

      const pending = pendingOffers(wave.job);
      expect(pending.map((o) => o.courierId)).toEqual(
        [1, 2, 3].slice(0, settings.waveSize).map(courierId),
      );
      expect(pending.every((o) => o.expiresAt.equals(now.add(timeout)))).toBe(true);
      expect(wave.job).toMatchObject({ round: 1, nextActionAt: now.add(timeout) });
      expect(types(wave.events)).toEqual(
        Array.from({ length: settings.waveSize }, () => 'dispatch.offer-sent.v1'),
      );
      expect(wave.events.every((e) => e.aggregateVersion === 1)).toBe(true);
    });

    it('keeps the offers open until the timeout, then expires them and asks for the next wave', () => {
      const job = offered(1, 2, 3);
      const almost = now.add(timeout).subtract({ milliseconds: 1 });

      expect(sweep(job, almost, settings)).toMatchObject({ changed: false, waveDue: false });

      const swept = sweep(job, now.add(timeout), settings);
      expect(swept.waveDue).toBe(true);
      expect(pendingOffers(swept.job)).toEqual([]);
      expect(types(swept.events)).toEqual(
        Array.from({ length: settings.waveSize }, () => 'dispatch.offer-expired.v1'),
      );
      expect(swept.events.every((e) => e.aggregateVersion === 2)).toBe(true);
    });

    it('offers couriers not asked yet before asking again those whose offer expired', () => {
      const first = offered(1, 2, 3, 4, 5);
      const later = now.add(timeout);
      const swept = sweep(first, later, settings);
      const second = sendWave(swept.job, candidates(1, 2, 3, 4, 5), later, settings, nextOfferId);

      const fresh = [1, 2, 3, 4, 5].slice(settings.waveSize, settings.waveSize * 2);
      expect(pendingOffers(second.job).map((o) => o.courierId)).toEqual(fresh.map(courierId));

      const onlyAskedBefore = sendWave(swept.job, candidates(1), later, settings, nextOfferId);
      expect(pendingOffers(onlyAskedBefore.job).map((o) => o.courierId)).toEqual([courierId(1)]);
    });

    it('counts a round with no candidate and tries again after one timeout', () => {
      const swept = sweep(open(), now, settings);
      const empty = sendWave(swept.job, [], now, settings, nextOfferId);

      expect(empty.events).toEqual([]);
      expect(empty.job).toMatchObject({ round: 1, nextActionAt: now.add(timeout) });
      expect(sweep(empty.job, now.add(timeout), settings).waveDue).toBe(true);
    });

    it(`is exhausted after ${settings.maxRounds} unanswered rounds, for a dispatcher`, () => {
      let job = open();
      let at = now;
      for (let round = 1; round <= settings.maxRounds; round += 1) {
        const swept = sweep(job, at, settings);
        expect(swept.waveDue).toBe(true);
        job = sendWave(swept.job, candidates(round), at, settings, nextOfferId).job;
        at = at.add(timeout);
      }

      const last = sweep(job, at, settings);
      expect(last.job.status).toBe('EXHAUSTED');
      expect(last.job.nextActionAt).toBeUndefined();
      expect(types(last.events)).toEqual([
        'dispatch.offer-expired.v1',
        'dispatch.job-exhausted.v1',
      ]);
      expect(last.events[1]).toMatchObject({
        aggregateId: jobId,
        aggregateVersion: last.job.version,
        payload: { deliveryId, rounds: settings.maxRounds },
      });
      expect(codeOf(() => sendWave(last.job, candidates(9), at, settings, nextOfferId))).toBe(
        'dispatch.not-offering',
      );
    });
  });

  describe('answers', () => {
    it('assigns the delivery to the courier who accepts and withdraws the other offers', () => {
      const job = offered(1, 2);
      const change = answerOffer(
        job,
        offerTo(job, 1),
        courierId(1),
        'accept',
        now.add({ seconds: 5 }),
      );

      expect(change.job).toMatchObject({
        status: 'ASSIGNED',
        assignment: { courierId: courierId(1), vehicle: 'car', method: 'offer' },
      });
      expect(change.job.nextActionAt).toBeUndefined();
      expect(pendingOffers(change.job)).toEqual([]);
      expect(types(change.events)).toEqual([
        'dispatch.offer-accepted.v1',
        ...(settings.waveSize > 1 ? ['dispatch.offer-withdrawn.v1'] : []),
        'dispatch.courier-assigned.v1',
      ]);
      expect(change.events.at(-1)).toMatchObject({
        aggregateVersion: change.job.version,
        payload: { courierId: courierId(1), method: 'offer', previousCourierId: null },
      });
    });

    it('refuses an answer once the offer expired, and from a courier without an offer', () => {
      const job = offered(1, 2);

      const first = offerTo(job, 1);
      expect(codeOf(() => answerOffer(job, first, courierId(1), 'accept', now.add(timeout)))).toBe(
        'offer.expired',
      );
      expect(codeOf(() => answerOffer(job, first, courierId(9), 'accept', now))).toBe(
        'offer.not-pending',
      );
    });

    it('moves on at once when the last offer of a wave is declined, and never asks that courier again', () => {
      const job = offered(1, 2);
      let declined = job;
      for (const offer of pendingOffers(job)) {
        declined = answerOffer(
          declined,
          offer.id,
          offer.courierId,
          'decline',
          now.add({ seconds: 1 }),
        ).job;
      }

      const swept = sweep(declined, now.add({ seconds: 1 }), settings);
      expect(swept.waveDue).toBe(true);
      const next = sendWave(swept.job, candidates(1, 2), now, settings, nextOfferId);
      const askedAgain = pendingOffers(next.job).map((o) => o.courierId);
      expect(askedAgain).toEqual(settings.waveSize > 1 ? [] : [courierId(2)]);
    });
  });

  describe('dispatcher actions', () => {
    it('assigns by hand after the job was exhausted, and reassigns to another courier', () => {
      const exhausted: DispatchJob = { ...open(), status: 'EXHAUSTED', round: settings.maxRounds };
      const assigned = assignManually(exhausted, courierId(7), 'van', now);

      expect(assigned.job).toMatchObject({
        status: 'ASSIGNED',
        assignment: { courierId: courierId(7), vehicle: 'van', method: 'manual' },
      });

      const reassigned = assignManually(assigned.job, courierId(8), 'car', now);
      expect(reassigned.events.at(-1)).toMatchObject({
        type: 'dispatch.courier-assigned.v1',
        payload: { courierId: courierId(8), method: 'manual', previousCourierId: courierId(7) },
      });
      expect(codeOf(() => assignManually(reassigned.job, courierId(8), 'car', now))).toBe(
        'dispatch.already-assigned',
      );
    });

    it('withdraws the offers out when a dispatcher assigns during offering', () => {
      const change = assignManually(offered(1, 2), courierId(7), 'car', now);

      expect(types(change.events)).toEqual([
        ...Array.from({ length: settings.waveSize }, () => 'dispatch.offer-withdrawn.v1'),
        'dispatch.courier-assigned.v1',
      ]);
    });

    it('dispatches again without the courier who dropped the delivery', () => {
      const job = offered(1, 2);
      const assigned = answerOffer(job, offerTo(job, 1), courierId(1), 'accept', now).job;
      expect(assigned.stops).toBeUndefined();
      const again = redispatch(
        assigned,
        stops({ dropoffArea: { suburb: 'New Town', postcode: '4102' } }),
        now,
      );

      expect(again.job).toMatchObject({ status: 'OFFERING', round: 0, nextActionAt: now });
      expect(again.job.stops?.dropoffArea.suburb).toBe('New Town');
      expect(again.job.assignment).toBeUndefined();
      const wave = sendWave(again.job, candidates(1, 3, 4), now, settings, nextOfferId);
      expect(pendingOffers(wave.job).map((o) => o.courierId)).not.toContain(courierId(1));
    });

    it('stops when the delivery is cancelled, and refuses assignment afterwards', () => {
      const cancelled = cancelJob(offered(1, 2), now);

      expect(cancelled.job.status).toBe('CANCELLED');
      expect(pendingOffers(cancelled.job)).toEqual([]);
      expect(sweep(cancelled.job, now.add({ hours: 1 }), settings).changed).toBe(false);
      expect(codeOf(() => assignManually(cancelled.job, courierId(1), 'car', now))).toBe(
        'dispatch.cancelled',
      );
    });
  });

  describe('following the delivery', () => {
    it("refuses an answer to another courier's offer as if it did not exist", () => {
      const job = offered(1, 2);
      const other = offerTo(job, settings.waveSize > 1 ? 2 : 1);

      expect(codeOf(() => answerOffer(job, other, courierId(9), 'accept', now))).toBe(
        'offer.not-pending',
      );
      expect(offerOf(job, other, courierId(9))).toBeUndefined();
    });

    it('shows a courier only their own open offer, and not once it lapsed', () => {
      const job = offered(1, 2);

      expect(openOfferOf(job, courierId(1), now)?.id).toBe(offerTo(job, 1));
      expect(openOfferOf(job, courierId(9), now)).toBeUndefined();
      expect(openOfferOf(job, courierId(1), now.add(timeout))).toBeUndefined();
    });

    it('records a courier the delivery assigned, withdrawing offers without a courier-assigned event', () => {
      const change = recordAssignment(offered(1, 2), courierId(7), now);

      expect(change.job).toMatchObject({
        status: 'ASSIGNED',
        assignment: { courierId: courierId(7), method: 'manual' },
      });
      expect(change.job.stops).toBeUndefined();
      expect(types(change.events)).toEqual(
        Array.from({ length: settings.waveSize }, () => 'dispatch.offer-withdrawn.v1'),
      );
      expect(recordAssignment(change.job, courierId(7), now).job).toBe(change.job);
    });

    it('restarts offering only after every round lapsed', () => {
      const exhausted: DispatchJob = { ...open(), status: 'EXHAUSTED', round: settings.maxRounds };
      const restarted = restartOffering(exhausted, now);

      expect(restarted.job).toMatchObject({ status: 'OFFERING', round: 0, nextActionAt: now });
      expect(restarted.job.stops).toEqual(stops());
      expect(codeOf(() => restartOffering(offered(1), now))).toBe('dispatch.not-exhausted');
    });

    it('opens a scheduled job early, and leaves an open one as it is', () => {
      const waiting = open(now.add({ hours: 3 }));
      const early = openEarly(waiting, now.add({ minutes: 1 }));

      expect(early.job).toMatchObject({ status: 'WAITING', opensAt: now.add({ minutes: 1 }) });
      expect(sweep(early.job, now.add({ minutes: 1 }), settings).opened).toBe(true);
      expect(openEarly(offered(1), now).job.version).toBe(offered(1).version);
    });

    it('notes the delivery version it followed, bumping its own once', () => {
      const job = offered(1);
      const unchanged = followedDeliveryVersion(job, job, 4);
      expect(unchanged).toMatchObject({ deliveryVersion: 4, version: job.version + 1 });

      const changed = recordAssignment(job, courierId(7), now).job;
      expect(followedDeliveryVersion(job, changed, 5).version).toBe(changed.version);
    });
  });
  describe('smart dispatch (handoff 80)', () => {
    const suggestion = (n: number, kind: Suggestion['kind'] = 'assisted'): Suggestion => ({
      kind,
      courierId: courierId(n),
      vehicle: 'car',
      action: 'offer',
      etaSeconds: 300,
      cost: {
        etaMinutes: 5,
        etaKind: 'straight',
        contractorPenalty: 0,
        idleBonus: 0,
        fairnessBonus: 0,
        reliability: 0,
        total: 5,
      },
      at: now,
    });
    const due = (): DispatchJob => sweep(open(), now, settings).job;

    it('gives a job to an employee directly, without an offer', () => {
      const change = assignDirectly(due(), { courierId: courierId(4), vehicle: 'car', etaSeconds: 240 }, now);

      expect(change.job).toMatchObject({
        status: 'ASSIGNED',
        round: 1,
        assignment: { courierId: courierId(4), method: 'direct', etaSeconds: 240 },
      });
      expect(change.job.offers).toEqual([]);
      expect(types(change.events)).toEqual(['dispatch.courier-assigned.v1']);
      expect(change.events[0]?.payload).toMatchObject({ method: 'direct', previousCourierId: null });
    });

    it('never assigns directly over offers out, a manual-only job or an excluded courier', () => {
      expect(codeOf(() => assignDirectly(offered(1), { courierId: courierId(4), vehicle: 'car' }, now))).toBe(
        'dispatch.wave-not-due',
      );
      const manual = setManualOnly(due(), true, now).job;
      expect(codeOf(() => assignDirectly(manual, { courierId: courierId(4), vehicle: 'car' }, now))).toBe(
        'dispatch.manual-only',
      );
      const direct = assignDirectly(due(), { courierId: courierId(4), vehicle: 'car' }, now).job;
      const declined = declineDirectAssignment(direct, courierId(4), 'vehicle-problem', now).job;
      expect(codeOf(() => assignDirectly(declined, { courierId: courierId(4), vehicle: 'car' }, now))).toBe(
        'dispatch.courier-excluded',
      );
    });

    it('lets the employee decline with a reason, and names them on the next assignment', () => {
      const direct = assignDirectly(due(), { courierId: courierId(4), vehicle: 'car' }, now).job;
      const later = now.add({ minutes: 2 });
      const declined = declineDirectAssignment(direct, courierId(4), 'on-break', later);

      expect(declined.job).toMatchObject({
        status: 'OFFERING',
        round: 0,
        nextActionAt: later,
        releasedCourierId: courierId(4),
      });
      expect(declined.job.assignment).toBeUndefined();
      expect(declined.job.excludedCourierIds).toContain(courierId(4));
      expect(declined.events[0]).toMatchObject({
        type: 'dispatch.assignment-declined.v1',
        payload: { courierId: courierId(4), reason: 'on-break' },
      });

      const next = sendWave(declined.job, candidates(5), later, settings, nextOfferId).job;
      const accepted = answerOffer(next, offerTo(next, 5), courierId(5), 'accept', later);
      expect(accepted.events.find((e) => e.type === 'dispatch.courier-assigned.v1')?.payload).toMatchObject({
        previousCourierId: courierId(4),
      });
      expect(accepted.job.releasedCourierId).toBeUndefined();
    });

    it('refuses a decline from anyone but the directly assigned courier', () => {
      const direct = assignDirectly(due(), { courierId: courierId(4), vehicle: 'car' }, now).job;
      expect(codeOf(() => declineDirectAssignment(direct, courierId(5), 'other', now))).toBe('dispatch.not-direct');
      const viaOffer = recordAssignment(due(), courierId(6), now).job;
      expect(codeOf(() => declineDirectAssignment(viaOffer, courierId(6), 'other', now))).toBe(
        'dispatch.not-direct',
      );
    });

    it('holds an assisted job for a dispatcher with the suggestion, and the sweep leaves it', () => {
      const held = holdWithSuggestion(due(), suggestion(3));

      expect(isParked(held)).toBe(true);
      expect(held.suggestion?.courierId).toBe(courierId(3));
      // With no next action, the due-jobs query never loads it; a sweep would write nothing.
      expect(held.nextActionAt).toBeUndefined();
      expect(sweep(held, now.add({ hours: 1 }), settings).changed).toBe(false);
    });

    it('drops an assisted suggestion when a wave goes out, and keeps a shadow one', () => {
      const assisted = { ...holdWithSuggestion(due(), suggestion(3)), nextActionAt: now };
      expect(sendWave(assisted, candidates(1), now, settings, nextOfferId).job.suggestion).toBeUndefined();

      const shadow = withShadow(due(), suggestion(3, 'shadow'));
      expect(sendWave(shadow, candidates(1), now, settings, nextOfferId).job.suggestion?.kind).toBe('shadow');
      expect(withShadow(due(), undefined).suggestion).toBeUndefined();
    });

    it('carries a pay boost on the offer and the assignment', () => {
      const boost = { percent: 15, capMinor: 400 };
      const wave = sendWave(due(), candidates(1), now, settings, nextOfferId, boost).job;
      expect(wave.offers[0]?.payBoost).toEqual(boost);
      const accepted = answerOffer(wave, offerTo(wave, 1), courierId(1), 'accept', now);
      expect(accepted.job.assignment?.payBoost).toEqual(boost);
      expect(accepted.events.find((e) => e.type === 'dispatch.courier-assigned.v1')?.payload).toMatchObject({
        boostPercent: 15,
        boostCapMinor: 400,
      });
    });

    it('marks a delivery manual only: withdraws offers out and parks it; unmarking resumes it', () => {
      const marked = setManualOnly(offered(1, 2), true, now);

      expect(marked.job.manualOnly).toBe(true);
      expect(isParked(marked.job)).toBe(true);
      expect(pendingOffers(marked.job)).toEqual([]);
      expect(types(marked.events).every((t) => t === 'dispatch.offer-withdrawn.v1')).toBe(true);
      expect(marked.events.length).toBe(Math.min(2, settings.waveSize));
      expect(setManualOnly(marked.job, true, now)).toEqual({ job: marked.job, events: [] });

      const later = now.add({ minutes: 1 });
      const unmarked = setManualOnly(marked.job, false, later).job;
      expect(unmarked.manualOnly).toBeUndefined();
      expect(unmarked.nextActionAt).toEqual(later);
      expect(unmarked.version).toBe(marked.job.version + 1);
    });

    it('marks a waiting job without parking it, and refuses a closed one', () => {
      const waiting = setManualOnly(open(now.add({ hours: 3 })), true, now).job;
      expect(waiting).toMatchObject({ status: 'WAITING', manualOnly: true });

      const assigned = recordAssignment(due(), courierId(2), now).job;
      expect(codeOf(() => setManualOnly(assigned, true, now))).toBe('dispatch.not-open');
    });
  });
});

import { geoPoint, parseId, Temporal, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import { InMemoryCouriers } from '../../../../../test/support/dispatch-couriers';
import {
  FakeCourierAccounts,
  FakeCourierEmployment,
  FakeDeliveryFacts,
  FakeUnitOfWork,
  InMemoryDispatchJobs,
  makeAdvancer,
  RecordingAudit,
  RecordingOutbox,
  smartFakes,
} from '../../../../../test/support/dispatch-fakes';
import {
  AU,
  courier,
  courierId,
  dispatchSettings,
  requirements,
  stops,
  ZZ,
} from '../../../../../test/support/dispatch-markets';
import { openGate } from '../../../../../test/support/system-only-denial';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  isParked,
  openDispatchJob,
  pendingOffers,
  recordAssignment,
  type DispatchJob,
} from '../../domain/dispatch-job';
import type { DispatchSettings } from '../../domain/dispatch-settings';
import type { SmartSettings } from '../../domain/smart-dispatch';
import { AnswerOffer } from './answer-offer.use-case';
import { AdvanceDispatchJobs } from './advance-dispatch-jobs.use-case';
import { OpenDispatchJob } from './open-dispatch-job.use-case';
import {
  ConfirmSuggestion,
  DeclineDirectAssignment,
  PauseAutomation,
  ResumeAutomation,
  SetCourierManualOnly,
  SetDeliveryManualOnly,
  ViewDirectAssignment,
} from './smart-dispatch.use-case';

const start = Temporal.Instant.from('2026-11-02T08:00:00Z');
const deliveryId = '0190a000-0000-7000-8000-0000000000d1' as Id<'Delivery'>;

let eventCounter = 0;
function delivered(): EventDelivery {
  eventCounter += 1;
  const id = parseId<'event'>(
    `0190b000-0000-7000-8000-${eventCounter.toString(16).padStart(12, '0')}`,
  );
  if (!id.ok) throw new Error('bad id');
  return { eventId: id.value, subscriber: 'dispatch.test', attempt: 1 };
}

/** Smart settings with every feature off and nothing escalated, for a test to switch on. */
function quiet(base: SmartSettings): SmartSettings {
  return {
    ...base,
    scoring: 'off',
    employeeDirect: 'off',
    eta: { ...base.eta, source: 'straight' },
    escalation: {
      radius: { ...base.escalation.radius, enabled: false },
      wave: { ...base.escalation.wave, enabled: false },
    },
    payBoost: { ...base.payBoost, enabled: false },
    areaModes: {},
    windows: [],
    batch: { ...base.batch, state: 'off' },
    soonFree: { ...base.soonFree, state: 'off' },
    stacking: { ...base.stacking, state: 'off' },
  };
}

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('smart dispatch in %s (handoff 80)', (_code, marketId: MarketId) => {
  const market = testMarketContext(marketId, 'mondapac');
  const system = testCallContext(market, 'system');
  const signedIn = (population: 'courier' | 'admin', accountId: string) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: accountId as never,
        sessionId: '0190c000-0000-7000-8000-000000000001' as never,
        merchantId: null,
      }),
      `dispatch-${population}-0001`,
    );
  const courierCall = (n: number) => signedIn('courier', courierId(n));
  const dispatcher = signedIn('admin', '0190c000-0000-7000-8000-0000000000ad');
  const base = dispatchSettings.get(marketId);

  function setUp(tweak: (s: DispatchSettings) => DispatchSettings = (s) => s) {
    let current: DispatchSettings = tweak({ ...base, smart: quiet(base.smart) });
    const settings = { get: () => current };
    const gate = openGate();
    const clock = new FixedClock(start);
    const jobs = new InMemoryDispatchJobs();
    const outbox = new RecordingOutbox();
    const audit = new RecordingAudit();
    const unitOfWork = new FakeUnitOfWork(outbox, audit);
    const couriers = new InMemoryCouriers();
    const facts = new FakeDeliveryFacts();
    const accounts = new FakeCourierAccounts();
    const employment = new FakeCourierEmployment();
    const ids = new SequenceIdGenerator(clock);
    const smart = smartFakes();
    const advancer = makeAdvancer(
      jobs,
      settings,
      couriers,
      couriers,
      facts,
      outbox,
      unitOfWork,
      ids,
      clock,
      smart,
    );
    facts.book(deliveryId);
    const deps = {
      jobs,
      pauses: smart.pauses,
      holds: smart.holds,
      settings,
      couriers: accounts,
      employment,
      outbox,
      audit,
      unitOfWork,
      ids,
      clock,
    };
    return {
      clock,
      jobs,
      outbox,
      audit,
      couriers,
      accounts,
      employment,
      smart,
      set: (next: (s: DispatchSettings) => DispatchSettings) => {
        current = next(current);
      },
      open: new OpenDispatchJob(gate, {
        jobs,
        facts,
        settings,
        unitOfWork,
        ids,
        clock,
        advancer,
      }),
      sweeper: new AdvanceDispatchJobs(gate, {
        jobs,
        unitOfWork,
        clock,
        advancer,
        settings,
        pauses: smart.pauses,
        audit,
      }),
      answer: new AnswerOffer(gate, { jobs, outbox, unitOfWork, clock }),
      pause: new PauseAutomation(gate, deps),
      resume: new ResumeAutomation(gate, deps),
      manualOnly: new SetDeliveryManualOnly(gate, deps),
      courierManualOnly: new SetCourierManualOnly(gate, deps),
      confirm: new ConfirmSuggestion(gate, deps),
      decline: new DeclineDirectAssignment(gate, deps),
      viewDirect: new ViewDirectAssignment(gate, deps),
    };
  }
  type Setup = ReturnType<typeof setUp>;

  /** Courier n, n * 500 m from the pickup, located so straight-line ETA follows distance. */
  function put(
    t: Setup,
    n: number,
    overrides: Parameters<typeof courier>[1] = {},
    metres = n * 500,
  ) {
    t.couriers.put(
      market,
      courier(n, overrides),
      metres,
      geoPoint(-27.47 + metres / 111_000, 153.02),
    );
  }
  const book = (t: Setup) =>
    t.open.execute(system, { delivery: delivered(), deliveryId, deliveryVersion: 1 });
  const sweep = async (t: Setup) => {
    const swept = await t.sweeper.execute(system, {});
    if (!swept.ok) throw new Error(swept.error.code);
  };
  const jobOf = async (t: Setup) => (await t.jobs.findByDelivery(market, deliveryId))!;
  const offeredTo = async (t: Setup) => pendingOffers(await jobOf(t)).map((o) => o.courierId);
  /** Another delivery's job, assigned to `courier`: that courier is busy. */
  let otherCounter = 0;
  const busyJob = (courier: Id<'Courier'>): DispatchJob => {
    otherCounter += 1;
    const suffix = otherCounter.toString(16).padStart(12, '0');
    const job = openDispatchJob(
      {
        id: `0190a000-0000-7000-8001-${suffix}` as Id<'DispatchJob'>,
        marketId,
        deliveryId: `0190a000-0000-7000-8002-${suffix}` as Id<'Delivery'>,
        requirements: requirements(),
        stops: stops(),
        deliveryVersion: 1,
      },
      start,
      base,
    );
    return recordAssignment(job, courier, start).job;
  };
  const later = (t: Setup, seconds: number) => t.clock.set(t.clock.now().add({ seconds }));

  describe('ranking and direct assignment', () => {
    it('offers by distance with every feature off, as before', async () => {
      const t = setUp();
      put(t, 1);
      put(t, 2, { employed: true });
      await book(t);

      expect((await offeredTo(t))[0]).toBe(courierId(1));
      expect((await jobOf(t)).suggestion).toBeUndefined();
    });

    it('puts a nearby employee first with scoring on and employees preferred', async () => {
      const t = setUp((s) => ({
        ...s,
        preferEmployed: true,
        smart: { ...s.smart, scoring: 'on' },
      }));
      put(t, 1);
      put(t, 2, { employed: true });
      await book(t);

      expect((await offeredTo(t))[0]).toBe(courierId(2));
    });

    it('gives the job directly to the best employee with direct assignment on', async () => {
      const t = setUp((s) => ({
        ...s,
        preferEmployed: true,
        smart: { ...s.smart, scoring: 'on', employeeDirect: 'on' },
      }));
      put(t, 1);
      put(t, 2, { employed: true });
      await book(t);

      const job = await jobOf(t);
      expect(job).toMatchObject({
        status: 'ASSIGNED',
        assignment: { courierId: courierId(2), method: 'direct' },
      });
      expect(t.outbox.events.map((e) => e.type)).toContain('dispatch.courier-assigned.v2');
    });

    it('keeps the classic order in shadow, shows the smart pick and counts agreement', async () => {
      const t = setUp((s) => ({ ...s, smart: { ...s.smart, scoring: 'shadow' } }));
      // Courier 2 is a minute further but idle for hours: the cost prefers them.
      put(t, 1, { idleSince: start });
      put(t, 2);
      await book(t);

      const job = await jobOf(t);
      expect((await offeredTo(t))[0]).toBe(courierId(1));
      expect(job.suggestion).toMatchObject({
        kind: 'shadow',
        courierId: courierId(2),
        actualCourierId: courierId(1),
      });
      expect(t.smart.metrics.lines).toContain(`shadow ${marketId} scoring false`);
    });

    it('never offers a courier who is busy or kept out of automatic dispatch', async () => {
      const t = setUp((s) => ({ ...s, smart: { ...s.smart, scoring: 'on' } }));
      put(t, 1);
      put(t, 2);
      put(t, 3);
      t.smart.holds.heldIds.set(courierId(1), start);
      await t.jobs.insert(market, busyJob(courierId(2)));
      await book(t);

      expect((await offeredTo(t))[0]).toBe(courierId(3));
      expect(await offeredTo(t)).not.toContain(courierId(1));
      expect(await offeredTo(t)).not.toContain(courierId(2));
    });

    it('falls back to the straight line when routing is down, and counts it', async () => {
      const t = setUp((s) => ({
        ...s,
        smart: { ...s.smart, scoring: 'on', eta: { ...s.smart.eta, source: 'osrm' } },
      }));
      t.smart.travel.down.add('osrm');
      put(t, 1);
      await book(t);

      expect((await offeredTo(t))[0]).toBe(courierId(1));
      expect(t.smart.metrics.lines).toContain(`fallback ${marketId} osrm`);
    });

    it('widens the radius and the wave from the configured rounds', async () => {
      const t = setUp((s) => ({
        ...s,
        waveSize: 1,
        maxRounds: 6,
        smart: {
          ...s.smart,
          escalation: {
            radius: { enabled: true, fromRound: 2, factor: 2 },
            wave: { enabled: true, fromRound: 2, size: 3 },
          },
        },
      }));
      const far = base.searchRadiusMetres * 1.5;
      put(t, 1);
      put(t, 7, {}, far);
      put(t, 8, {}, far + 10);
      await book(t);
      expect(await offeredTo(t)).toEqual([courierId(1)]);

      later(t, base.offerTimeoutSeconds);
      await sweep(t);
      // Round 2: the wider circle reaches couriers 7 and 8; courier 1's offer expired and comes last.
      expect(await offeredTo(t)).toEqual([courierId(7), courierId(8), courierId(1)]);
    });
  });

  describe('pay boost', () => {
    it('puts the boost on offers from the configured round and on the accepted assignment event', async () => {
      const t = setUp((s) => ({
        ...s,
        waveSize: 1,
        maxRounds: 4,
        smart: {
          ...s.smart,
          payBoost: { enabled: true, fromRound: 2, percent: 20, capMinor: 300 },
        },
      }));
      put(t, 1);
      put(t, 2);
      await book(t);
      const [first] = pendingOffers(await jobOf(t));
      expect(first!.round).toBe(1);
      expect(first!.payBoost).toBeUndefined();

      later(t, base.offerTimeoutSeconds);
      await sweep(t);
      const [second] = pendingOffers(await jobOf(t));
      expect(second!.round).toBe(2);
      expect(second!.payBoost).toEqual({ percent: 20, capMinor: 300 });

      t.outbox.take();
      const accepted = await t.answer.execute(signedIn('courier', second!.courierId), {
        offerId: second!.id,
        answer: 'accept',
      });
      expect(accepted.ok).toBe(true);
      const assigned = t.outbox.events.find((e) => e.type === 'dispatch.courier-assigned.v2');
      expect(assigned?.payload).toMatchObject({
        method: 'offer',
        boostPercent: 20,
        boostCapMinor: 300,
      });
    });

    it('carries no boost while it is off, and none on a first-round offer', async () => {
      const t = setUp();
      put(t, 1);
      await book(t);
      const [offer] = pendingOffers(await jobOf(t));
      t.outbox.take();
      await t.answer.execute(signedIn('courier', offer!.courierId), {
        offerId: offer!.id,
        answer: 'accept',
      });
      const assigned = t.outbox.events.find((e) => e.type === 'dispatch.courier-assigned.v2');
      expect(assigned?.payload).toMatchObject({ boostPercent: null, boostCapMinor: null });
    });
  });

  describe('assisted mode', () => {
    it('holds the job with a suggestion that a dispatcher confirms', async () => {
      const t = setUp((s) => ({ ...s, mode: 'assisted' }));
      put(t, 1);
      put(t, 2);
      t.accounts.active.add(courierId(1));
      await book(t);

      const held = await jobOf(t);
      expect(isParked(held)).toBe(true);
      expect(held.suggestion).toMatchObject({ kind: 'assisted', courierId: courierId(1) });
      expect(await offeredTo(t)).toEqual([]);

      const confirmed = await t.confirm.execute(dispatcher, {
        deliveryId,
        courierId: courierId(1),
      });
      expect(confirmed.ok).toBe(true);
      expect(await offeredTo(t)).toEqual([courierId(1)]);
      expect((await jobOf(t)).suggestion).toBeUndefined();
      expect(t.audit.entries.map((e) => e.action)).toContain('dispatch.job.suggestion-confirmed');
    });

    it('refuses a stale suggestion and drops it so the next sweep suggests again', async () => {
      const t = setUp((s) => ({ ...s, mode: 'assisted' }));
      put(t, 1);
      put(t, 2);
      t.accounts.active.add(courierId(1));
      await book(t);

      const wrong = await t.confirm.execute(dispatcher, { deliveryId, courierId: courierId(2) });
      expect(!wrong.ok && wrong.error.code).toBe('dispatch.suggestion-stale');

      await t.jobs.insert(market, busyJob(courierId(1)));
      const busy = await t.confirm.execute(dispatcher, { deliveryId, courierId: courierId(1) });
      expect(!busy.ok && busy.error.code).toBe('dispatch.suggestion-stale');
      expect((await jobOf(t)).suggestion).toBeUndefined();

      await sweep(t);
      expect((await jobOf(t)).suggestion).toMatchObject({
        kind: 'assisted',
        courierId: courierId(2),
      });
    });
  });

  describe('package 81 hardening', () => {
    /** As if another unit had just committed: courier `n` holds a job (no async step). */
    const makeBusy = (t: Setup, n: number) => {
      const job = busyJob(courierId(n));
      t.jobs.jobs.set(`${marketId}|${job.id}`, job);
    };

    it('locks the candidates and drops one who became busy since the ranking (Hassan L1)', async () => {
      const t = setUp((s) => ({ ...s, waveSize: 2, smart: { ...s.smart, scoring: 'on' } }));
      put(t, 1);
      put(t, 2);
      t.jobs.onLock = () => makeBusy(t, 1);
      await book(t);

      expect(t.jobs.locked[0]).toEqual(expect.arrayContaining([courierId(1), courierId(2)]));
      expect(await offeredTo(t)).toEqual([courierId(2)]);
    });

    it('never gives a courier made busy in the race a direct assignment either', async () => {
      const t = setUp((s) => ({
        ...s,
        preferEmployed: true,
        smart: { ...s.smart, scoring: 'on', employeeDirect: 'on' },
      }));
      put(t, 1);
      put(t, 2, { employed: true });
      t.jobs.onLock = () => makeBusy(t, 2);
      await book(t);

      const job = await jobOf(t);
      expect(job.status).toBe('OFFERING');
      expect(await offeredTo(t)).toEqual([courierId(1)]);
    });

    it('locks the courier on confirm, and refuses when they became busy meanwhile', async () => {
      const t = setUp((s) => ({ ...s, mode: 'assisted' }));
      put(t, 1);
      t.accounts.active.add(courierId(1));
      await book(t);
      t.jobs.locked.length = 0;
      t.jobs.onLock = () => makeBusy(t, 1);

      const confirmed = await t.confirm.execute(dispatcher, {
        deliveryId,
        courierId: courierId(1),
      });
      expect(t.jobs.locked).toEqual([[courierId(1)]]);
      expect(!confirmed.ok && confirmed.error.code).toBe('dispatch.suggestion-stale');
      expect((await jobOf(t)).suggestion).toBeUndefined();
    });

    it('refuses the confirm when the courier is no longer active, and drops the suggestion (L3)', async () => {
      const t = setUp((s) => ({ ...s, mode: 'assisted' }));
      put(t, 1);
      t.accounts.active.add(courierId(1));
      await book(t);
      t.accounts.active.delete(courierId(1));

      const confirmed = await t.confirm.execute(dispatcher, {
        deliveryId,
        courierId: courierId(1),
      });
      expect(!confirmed.ok && confirmed.error.code).toBe('dispatch.courier-not-active');
      expect((await jobOf(t)).suggestion).toBeUndefined();
      expect(await offeredTo(t)).toEqual([]);
    });

    it('refuses the confirm when a contractor became an employee (L3)', async () => {
      const t = setUp((s) => ({ ...s, mode: 'assisted' }));
      put(t, 1);
      t.accounts.active.add(courierId(1));
      await book(t);
      expect((await jobOf(t)).suggestion).toMatchObject({ employed: false, action: 'offer' });
      t.employment.types.set(courierId(1), 'employee');

      const confirmed = await t.confirm.execute(dispatcher, {
        deliveryId,
        courierId: courierId(1),
      });
      expect(!confirmed.ok && confirmed.error.code).toBe('dispatch.courier-employment-changed');
      expect((await jobOf(t)).suggestion).toBeUndefined();
    });

    it('refuses a direct assignment when the employee became a contractor (L3)', async () => {
      const t = setUp((s) => ({
        ...s,
        mode: 'assisted',
        preferEmployed: true,
        smart: { ...s.smart, employeeDirect: 'on' },
      }));
      put(t, 1, { employed: true });
      t.accounts.active.add(courierId(1));
      t.employment.types.set(courierId(1), 'employee');
      await book(t);
      expect((await jobOf(t)).suggestion).toMatchObject({ employed: true, action: 'direct' });
      t.employment.types.set(courierId(1), 'contractor');

      const refused = await t.confirm.execute(dispatcher, {
        deliveryId,
        courierId: courierId(1),
      });
      expect(!refused.ok && refused.error.code).toBe('dispatch.courier-employment-changed');
      expect((await jobOf(t)).status).not.toBe('ASSIGNED');

      // Unknown to fleet (or fleet down): refused as not active, never assigned.
      await sweep(t);
      t.employment.types.set(courierId(1), undefined);
      const unknown = await t.confirm.execute(dispatcher, {
        deliveryId,
        courierId: courierId(1),
      });
      expect(!unknown.ok && unknown.error.code).toBe('dispatch.courier-not-active');
    });

    it('confirms a direct assignment when the employment still holds', async () => {
      const t = setUp((s) => ({
        ...s,
        mode: 'assisted',
        preferEmployed: true,
        smart: { ...s.smart, employeeDirect: 'on' },
      }));
      put(t, 1, { employed: true });
      t.accounts.active.add(courierId(1));
      t.employment.types.set(courierId(1), 'employee');
      await book(t);

      const confirmed = await t.confirm.execute(dispatcher, {
        deliveryId,
        courierId: courierId(1),
      });
      expect(confirmed.ok).toBe(true);
      expect(await jobOf(t)).toMatchObject({
        status: 'ASSIGNED',
        assignment: { courierId: courierId(1), method: 'direct' },
      });
    });
  });

  describe('manual control', () => {
    it('parks every job of a paused Market until a dispatcher resumes it', async () => {
      const t = setUp();
      put(t, 1);
      const paused = await t.pause.execute(dispatcher, { reason: 'Storm on the M1' });
      expect(paused.ok).toBe(true);
      await book(t);
      expect(isParked(await jobOf(t))).toBe(true);
      expect(await offeredTo(t)).toEqual([]);

      if (!paused.ok) throw new Error('not paused');
      expect((await t.resume.execute(dispatcher, { pauseId: paused.value.id })).ok).toBe(true);
      await sweep(t);
      expect(await offeredTo(t)).toEqual([courierId(1)]);
      expect(t.audit.entries.map((e) => e.action)).toEqual(
        expect.arrayContaining(['dispatch.automation.paused', 'dispatch.automation.resumed']),
      );
    });

    it('pauses only the named service area', async () => {
      const t = setUp();
      put(t, 1);
      await t.pause.execute(dispatcher, { reason: 'Road closed', serviceAreaCode: 'area-2' });
      await book(t);
      expect(await offeredTo(t)).toEqual([courierId(1)]);
    });

    it('refuses a pause without a reason, or ending too far ahead', async () => {
      const t = setUp();
      const bare = await t.pause.execute(dispatcher, { reason: '  ' });
      expect(bare.ok).toBe(false);
      const far = await t.pause.execute(dispatcher, {
        reason: 'Long',
        resumeAt: start.add({ hours: 24 * 8 }).toString(),
      });
      expect(far.ok).toBe(false);
    });

    it('ends a pause by itself at its resume time, audited as the system once (Hassan L5)', async () => {
      const t = setUp();
      put(t, 1);
      const resumeAt = start.add({ minutes: 10 });
      await t.pause.execute(dispatcher, {
        reason: 'Lunch rush check',
        resumeAt: resumeAt.toString(),
      });
      await book(t);
      expect(await offeredTo(t)).toEqual([]);
      await sweep(t);
      expect(t.smart.pauses.pauses[0]!.endedAt).toBeNull();

      later(t, 10 * 60);
      await sweep(t);
      expect(await offeredTo(t)).toEqual([courierId(1)]);
      expect(t.smart.pauses.pauses[0]!.endedAt).toEqual(resumeAt);
      later(t, 60);
      await sweep(t);
      const resumed = t.audit.entries.filter((e) => e.action === 'dispatch.automation.resumed');
      expect(resumed).toHaveLength(1);
      expect(resumed[0]).toMatchObject({
        targetId: t.smart.pauses.pauses[0]!.id,
        before: { scope: 'market' },
      });
    });

    it('takes a delivery out of automatic dispatch and gives it back', async () => {
      const t = setUp();
      put(t, 1);
      put(t, 2);
      await book(t);
      expect(await offeredTo(t)).toHaveLength(Math.min(2, base.waveSize));

      const marked = await t.manualOnly.execute(dispatcher, { deliveryId, manualOnly: true });
      expect(marked.ok).toBe(true);
      expect(await offeredTo(t)).toEqual([]);
      later(t, base.offerTimeoutSeconds * 3);
      await sweep(t);
      expect(await offeredTo(t)).toEqual([]);

      await t.manualOnly.execute(dispatcher, { deliveryId, manualOnly: false });
      await sweep(t);
      expect((await offeredTo(t)).length).toBeGreaterThan(0);
    });

    it('keeps a courier out of automatic dispatch, audited', async () => {
      const t = setUp();
      put(t, 1);
      put(t, 2);
      t.accounts.active.add(courierId(1));
      const held = await t.courierManualOnly.execute(dispatcher, {
        courierId: courierId(1),
        manualOnly: true,
      });
      expect(held.ok).toBe(true);
      await book(t);
      expect(await offeredTo(t)).not.toContain(courierId(1));
      expect(t.audit.entries.map((e) => e.action)).toContain(
        'dispatch.courier.manual-only-changed',
      );
    });

    it('refuses these controls to a courier', async () => {
      const t = setUp();
      expect((await t.pause.execute(courierCall(1), { reason: 'x' })).ok).toBe(false);
      expect(
        (await t.manualOnly.execute(courierCall(1), { deliveryId, manualOnly: true })).ok,
      ).toBe(false);
    });
  });

  describe('an employee declines a direct assignment', () => {
    function direct() {
      return setUp((s) => ({
        ...s,
        preferEmployed: true,
        smart: { ...s.smart, scoring: 'on', employeeDirect: 'on' },
      }));
    }

    it('with one of the Market reasons: offering starts again without them', async () => {
      const t = direct();
      put(t, 1);
      put(t, 2, { employed: true });
      await book(t);
      const reason = base.smart.declineReasons[0]!;

      const view = await t.viewDirect.execute(courierCall(2), { deliveryId });
      expect(view.ok && view.value).toMatchObject({ direct: true });

      const declined = await t.decline.execute(courierCall(2), { deliveryId, reason });
      expect(declined.ok).toBe(true);
      expect(t.outbox.events.map((e) => e.type)).toContain('dispatch.assignment-declined.v1');

      await sweep(t);
      expect((await offeredTo(t))[0]).toBe(courierId(1));
      expect(await offeredTo(t)).not.toContain(courierId(2));
    });

    it('refuses a reason the Market does not offer, and another courier', async () => {
      const t = direct();
      put(t, 1);
      put(t, 2, { employed: true });
      await book(t);

      const odd = await t.decline.execute(courierCall(2), { deliveryId, reason: 'bored' });
      expect(!odd.ok && odd.error.code).toBe('validation.failed');
      const other = await t.decline.execute(courierCall(1), {
        deliveryId,
        reason: base.smart.declineReasons[0]!,
      });
      expect(!other.ok && other.error.code).toBe('dispatch.not-found');
    });
  });
});

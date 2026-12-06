import { err, ok, Temporal, type Result } from '@mondapac-drive/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { lastValueFrom, toArray } from 'rxjs';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import type {
  TrackingPageView,
  ViewTrackingLink,
} from '../application/use-cases/view-tracking-link.use-case';
import { TrackingLinkController } from './tracking-link.controller';

// The recipient's tracking page (package 54): the API stays read-only and token-scoped; the
// live channel closes after an outcome or a refusal, and a malformed token never reaches the
// use case.

const TOKEN = 'a'.repeat(43);
const RECORDED = Temporal.Instant.from('2026-12-06T01:02:03Z');

type Answer = Result<TrackingPageView, { readonly code: string }>;

function controllerOf(answers: Answer[]) {
  const calls: string[] = [];
  const view = {
    execute: (_context: unknown, input: { token: string }) => {
      calls.push(input.token);
      const next = answers.length > 1 ? answers.shift()! : answers[0]!;
      return Promise.resolve(next);
    },
    refreshIntervalSeconds: () => 0.001,
  } as unknown as ViewTrackingLink;
  return { controller: new TrackingLinkController(view), calls };
}

const running: TrackingPageView = {
  phase: 'on_the_way',
  reference: 'MP-1001',
  courierFirstName: 'Amina',
  vehicle: 'car',
  etaSeconds: 600,
  courier: { lat: -27.4812, lng: 153.0299, recordedAt: RECORDED },
  supportPhone: '+61700000000',
  pinDigits: 4,
};

describe.each(TEST_MARKETS)('tracking link controller in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'platform'), 'anonymous', 'track-0001');

  it('answers the view with the position time as an ISO string', async () => {
    const { controller } = controllerOf([ok(running)]);
    await expect(controller.view(context, TOKEN)).resolves.toEqual({
      ...running,
      courier: { lat: -27.4812, lng: 153.0299, recordedAt: '2026-12-06T01:02:03Z' },
    });
  });

  it.each(['short', 'a'.repeat(44), `${'a'.repeat(42)}!`])(
    'refuses a malformed token %j with 404 and never reads',
    async (token) => {
      const { controller, calls } = controllerOf([ok(running)]);
      await expect(controller.view(context, token)).rejects.toMatchObject({ status: 404 });
      expect(() => controller.stream(context, token, new AbortController().signal)).toThrow();
      expect(calls).toEqual([]);
    },
  );

  it('maps an expired link to 410 and an unknown one to 404', async () => {
    const expired = controllerOf([err({ code: 'tracking.link-expired' })]);
    await expect(expired.controller.view(context, TOKEN)).rejects.toMatchObject({ status: 410 });
    const unknown = controllerOf([err({ code: 'tracking.link-not-found' })]);
    await expect(unknown.controller.view(context, TOKEN)).rejects.toMatchObject({ status: 404 });
  });

  it('streams views until the outcome, which is the last event', async () => {
    const delivered: TrackingPageView = {
      phase: 'delivered',
      reference: 'MP-1001',
      supportPhone: '+61700000000',
    };
    const { controller } = controllerOf([ok(running), ok(running), ok(delivered)]);
    const events = await lastValueFrom(
      controller.stream(context, TOKEN, new AbortController().signal).pipe(toArray()),
    );
    expect(events.map((event) => event.type)).toEqual(['view', 'view', 'view']);
    expect(events.at(-1)?.data).toEqual(delivered);
  });

  it.each(['tracking.link-expired', 'tracking.link-not-found'])(
    'ends the stream with one code for every refusal (%s), so no oracle',
    async (code) => {
      const { controller } = controllerOf([ok(running), err({ code })]);
      const events = await lastValueFrom(
        controller.stream(context, TOKEN, new AbortController().signal).pipe(toArray()),
      );
      expect(events.at(-1)).toEqual({ type: 'end', data: { code: 'tracking.link-unavailable' } });
    },
  );
});

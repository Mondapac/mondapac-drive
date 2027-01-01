import { err, ok, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import { AU, assistantSettings, ZZ } from '../../../../../test/support/assistant-markets';
import { openGate } from '../../../../../test/support/system-only-denial';
import type { CopilotDependencies, CopilotModel } from '../ports';
import { CourierHelp } from './courier-help.use-case';
import { DeliverySummary } from './delivery-summary.use-case';
import { HelpPreview } from './help-preview.use-case';
import { ReplyDraft } from './reply-draft.use-case';

const deliveryId = '0190a000-0000-7000-8000-000000000001' as Id<'Delivery'>;

describe.each([AU, ZZ])('assistant use cases in %s', (marketId) => {
  const market = testMarketContext(marketId, 'default');
  const as = (population: 'admin' | 'courier') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: '0190a000-0000-7000-8000-0000000000a1' as never,
        sessionId: '0190a000-0000-7000-8000-0000000000b1' as never,
        merchantId: null,
      }),
      `assistant-${population}`,
    );
  const gate = openGate();
  const sent: { system: string; input: string }[] = [];
  const model = (text: string): CopilotModel => ({
    available: () => Promise.resolve(true),
    write: (_capability, _context, request) => {
      sent.push(request);
      return Promise.resolve({ ok: true, text, model: 'fake-model' });
    },
  });
  const deps = (over: Partial<CopilotDependencies> = {}): CopilotDependencies => ({
    settings: assistantSettings,
    timelines: { of: () => Promise.resolve(ok('{"status":"BOOKED"}')) },
    model: model('All good.'),
    clock: { now: () => Temporal.Instant.from('2027-01-01T00:00:00Z') },
    ...over,
  });

  it('gives couriers nothing while the help is off, and admins a preview', async () => {
    const courier = await new CourierHelp(gate, assistantSettings).execute(as('courier'), {});
    expect(courier).toEqual(ok({ enabled: false, articles: [] }));
    const preview = await new HelpPreview(gate, assistantSettings).execute(as('admin'), {
      question: 'offer',
    });
    expect(preview.ok && preview.value.articles[0]!.id).toBe('offers');
  });

  it('answers couriers when on and refuses a question too long', async () => {
    const on = {
      get: () => {
        const settings = assistantSettings.get(marketId);
        return { ...settings, courierHelp: { ...settings.courierHelp, enabled: true } };
      },
    };
    const help = new CourierHelp(gate, on);
    const found = await help.execute(as('courier'), { question: 'pin' });
    expect(found.ok && found.value.articles.length).toBeGreaterThan(0);
    const long = await help.execute(as('courier'), { question: 'a'.repeat(201) });
    expect(!long.ok && long.error.code).toBe('assistant.question-too-long');
    const admin = await help.execute(as('admin'), {});
    expect(!admin.ok && admin.error.code).toBe('access.denied');
  });

  it('writes a summary from the timeline', async () => {
    sent.length = 0;
    const result = await new DeliverySummary(gate, deps()).execute(as('admin'), { deliveryId });
    expect(result).toEqual(
      ok({ text: 'All good.', model: 'fake-model', generatedAt: '2027-01-01T00:00:00Z' }),
    );
    expect(sent[0]!.input).toBe('{"status":"BOOKED"}');
  });

  it('drafts only in a listed language', async () => {
    sent.length = 0;
    const draft = new ReplyDraft(gate, deps());
    const request = { deliveryId, audience: 'merchant' as const };
    const refused = await draft.execute(as('admin'), { ...request, language: 'xx' });
    expect(!refused.ok && refused.error.code).toBe('assistant.invalid-input');
    expect(sent).toEqual([]);
    const written = await draft.execute(as('admin'), { ...request, language: 'en' });
    expect(written.ok).toBe(true);
    expect(JSON.parse(sent[0]!.input)).toMatchObject({ audience: 'merchant', language: 'en' });
  });

  it('answers not found, not available and failed', async () => {
    const code = async (over: Partial<CopilotDependencies>) => {
      const result = await new DeliverySummary(gate, deps(over)).execute(as('admin'), {
        deliveryId,
      });
      return result.ok ? 'ok' : result.error.code;
    };
    const missing = err({ code: 'delivery.not-found', message: 'none' });
    expect(await code({ timelines: { of: () => Promise.resolve(missing) } })).toBe(
      'delivery.not-found',
    );
    expect(await code({ model: { ...model(''), available: () => Promise.resolve(false) } })).toBe(
      'ai.not-available',
    );
    expect(await code({ model: model('see https://x.test') })).toBe('ai.failed');
  });
});

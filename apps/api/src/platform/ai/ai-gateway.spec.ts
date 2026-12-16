import { Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock, SequenceIdGenerator } from '@mondapac-drive/shared-kernel/testing';
import {
  aiCallers,
  aiConfig,
  checkedRow,
  FakeAiUnitOfWork,
  FakeModelProvider,
  InMemoryAiUsageStore,
  serverError,
} from '../../../test/support/ai-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../test/support/test-config';
import { loadMarketConfigs } from '../market-config/market-config';
import { MarketRegistry } from '../market-config/market-registry';
import { AiGateway } from './ai-gateway';
import type { CapabilitySpec } from './capability';
import { CapabilityRegistry } from './capability-registry';
import { checkedInCatalogue } from './catalogue';
import { RouteCatalogue } from './catalogue/route-catalogue';
import type { AiGatewayControls, AiMarketControls } from './gateway-controls';
import { ModelGateway } from './model-gateway';
import type { ModelRequest } from './model-provider';
import { AiRouter } from './routing/ai-router';
import { AiUsage } from './usage/ai-usage';

const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const SPEC: CapabilitySpec = {
  id: 'reporting.test-summary',
  audience: 'admin',
  task: 'write',
  maxInputTokens: 2000,
  maxOutputTokens: 200,
  timeoutMs: 2000,
  promptVersion: 'test-1',
  dataCategories: ['ops-report-aggregates'],
};

const REQUEST: ModelRequest = {
  system: 'Summarise.',
  messages: [{ role: 'user', text: 'Deliveries 12, late 2. Ask ops@example.com or 0412 345 678.' }],
  maxOutputTokens: 200,
};

const BIG_CAP = 10_000_000;

describe.each(['AU', 'ZZ'])('AiGateway in %s', (code) => {
  const region = registry.get(code as never).ai.routing.regions[0]!;
  const callers = aiCallers(code);

  function controlsOf(change: Partial<AiMarketControls> = {}): AiMarketControls {
    return {
      stopped: false,
      capabilities: { [SPEC.id]: true },
      caps: { marketDay: BIG_CAP, marketMonth: BIG_CAP, capabilityDay: { [SPEC.id]: BIG_CAP } },
      models: { write: ['fam-a', 'fam-b'] },
      residency: { dataResidency: 'in-market-region', regions: [region] },
      ...change,
    };
  }

  function setUp(
    options: {
      controls?: AiMarketControls;
      catalogue?: RouteCatalogue;
      killSwitch?: boolean;
      keys?: { anthropic?: boolean; bedrock?: boolean };
    } = {},
  ) {
    const clock = new FixedClock(Temporal.Instant.from('2026-12-16T01:00:00Z'));
    const provider = new FakeModelProvider();
    const models = new ModelGateway(aiConfig(options.keys, options.killSwitch ?? false), provider);
    const catalogue =
      options.catalogue ??
      new RouteCatalogue([
        checkedRow('bedrock-mantle', 'fam-a', region),
        checkedRow('bedrock-mantle', 'fam-b', region),
      ]);
    const router = new AiRouter(catalogue, models, clock);
    const capabilities = new CapabilityRegistry();
    capabilities.register('reporting', [SPEC]);
    const store = new InMemoryAiUsageStore();
    const unit = new FakeAiUnitOfWork(store);
    const usage = new AiUsage(unit, store, clock, new SequenceIdGenerator(clock), registry);
    let controls = options.controls ?? controlsOf();
    const port: AiGatewayControls = { read: () => controls };
    const gateway = new AiGateway(models, capabilities, usage, clock, router, port);
    return {
      gateway,
      provider,
      store,
      unit,
      setControls: (next: AiMarketControls) => (controls = next),
    };
  }

  it('is on and answers when switched on, with a checked in-region route and room', async () => {
    const { gateway, provider, store } = setUp();
    provider.script.push('Twelve deliveries, two late.');

    expect(await gateway.status(SPEC.id, callers.admin)).toEqual({ on: true });
    const run = await gateway.run(SPEC.id, callers.admin, REQUEST);

    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.turn.text).toBe('Twelve deliveries, two late.');
    expect(run.route).toMatchObject({
      model: 'anthropic.fam-a',
      route: 'bedrock-mantle',
      attempt: 1,
    });
    expect(run.costMicroUsd).toBeGreaterThan(0);
    // One usage row, no text, and the reservation settled.
    expect([...store.calls.values()]).toEqual([
      expect.objectContaining({ capability: SPEC.id, outcome: 'ok', model: 'anthropic.fam-a' }),
    ]);
    expect(store.reservations.size).toBe(0);
    expect(JSON.stringify([...store.calls.values()])).not.toContain('Twelve');
  });

  it('masks an email and a phone number before the model sees them', async () => {
    const { gateway, provider } = setUp();
    await gateway.run(SPEC.id, callers.admin, REQUEST);

    const sent = provider.calls[0]!.request.messages[0]!.text;
    expect(sent).not.toContain('ops@example.com');
    expect(sent).not.toContain('0412 345 678');
    expect(sent).toContain('Deliveries 12, late 2.');
  });

  it('is off by default: the Market file switches nothing on and caps nothing', async () => {
    const market = registry.get(code as never).ai;
    expect(market.stopped).toBe(false);
    expect(market.capabilities).toEqual({});
    expect(market.caps.marketDayMicroUsd).toBe(0);
    expect(market.caps.marketMonthMicroUsd).toBe(0);
    expect(market.models.write).toEqual([]);

    const { gateway, provider } = setUp({
      controls: controlsOf({ capabilities: {}, models: {} }),
    });
    expect(await gateway.status(SPEC.id, callers.admin)).toEqual({ on: false, reason: 'off' });
    expect(await gateway.run(SPEC.id, callers.admin, REQUEST)).toMatchObject({
      ok: false,
      reason: 'off',
    });
    expect(provider.calls).toHaveLength(0);
  });

  it('stops everything on the emergency stop and on the kill switch', async () => {
    const stopped = setUp({ controls: controlsOf({ stopped: true }) });
    expect(await stopped.gateway.status(SPEC.id, callers.admin)).toEqual({
      on: false,
      reason: 'emergency-stop',
    });
    expect((await stopped.gateway.run(SPEC.id, callers.admin, REQUEST)).ok).toBe(false);

    const killed = setUp({ killSwitch: true });
    expect(await killed.gateway.status(SPEC.id, callers.admin)).toEqual({
      on: false,
      reason: 'kill-switch',
    });
    expect((await killed.gateway.run(SPEC.id, callers.admin, REQUEST)).ok).toBe(false);
    expect(stopped.provider.calls.length + killed.provider.calls.length).toBe(0);
  });

  it('is off for a courier, the system actor and an unknown capability', async () => {
    const { gateway, provider } = setUp();
    expect(await gateway.status(SPEC.id, callers.courier)).toEqual({ on: false, reason: 'off' });
    expect(await gateway.status(SPEC.id, callers.system)).toEqual({ on: false, reason: 'off' });
    expect(await gateway.status('reporting.unknown', callers.admin)).toEqual({
      on: false,
      reason: 'off',
    });
    expect((await gateway.run(SPEC.id, callers.courier, REQUEST)).ok).toBe(false);
    expect(provider.calls).toHaveLength(0);
  });

  it('has no route with the checked-in catalogue: no data terms are recorded yet', async () => {
    const { gateway, provider } = setUp({
      catalogue: checkedInCatalogue(),
      controls: controlsOf({ models: { write: ['claude-haiku-5-5', 'claude-sonnet-5-5'] } }),
    });
    expect(await gateway.status(SPEC.id, callers.admin)).toEqual({ on: false, reason: 'no-route' });
    expect((await gateway.run(SPEC.id, callers.admin, REQUEST)).ok).toBe(false);
    expect(provider.calls).toHaveLength(0);
  });

  it('has no route outside the Market region, on Anthropic API (no region) or without a key', async () => {
    const elsewhere = setUp({
      catalogue: new RouteCatalogue([
        checkedRow('bedrock-mantle', 'fam-a', 'us-east-1'),
        checkedRow('anthropic-api', 'fam-b', region),
      ]),
    });
    expect(await elsewhere.gateway.status(SPEC.id, callers.admin)).toEqual({
      on: false,
      reason: 'no-route',
    });
    const noKey = setUp({ keys: { anthropic: true, bedrock: false } });
    expect(await noKey.gateway.status(SPEC.id, callers.admin)).toEqual({
      on: false,
      reason: 'no-route',
    });
  });

  it('is over budget with a cap of 0, on any one of the three counters', async () => {
    for (const caps of [
      { marketDay: 0, marketMonth: BIG_CAP, capabilityDay: { [SPEC.id]: BIG_CAP } },
      { marketDay: BIG_CAP, marketMonth: 0, capabilityDay: { [SPEC.id]: BIG_CAP } },
      { marketDay: BIG_CAP, marketMonth: BIG_CAP, capabilityDay: {} },
    ]) {
      const { gateway, provider } = setUp({ controls: controlsOf({ caps }) });
      expect(await gateway.status(SPEC.id, callers.admin)).toEqual({
        on: false,
        reason: 'over-budget',
      });
      expect(await gateway.run(SPEC.id, callers.admin, REQUEST)).toMatchObject({
        ok: false,
        reason: 'over-budget',
      });
      expect(provider.calls).toHaveLength(0);
    }
  });

  it('stops calling once the spend reaches the day cap', async () => {
    const { gateway, provider, setControls } = setUp();
    const first = await gateway.run(SPEC.id, callers.admin, REQUEST);
    expect(first.ok).toBe(true);
    // A cap just over the first call's cost leaves no room for the most a second can cost.
    const cost = first.costMicroUsd;
    setControls(
      controlsOf({
        caps: { marketDay: cost + 1, marketMonth: BIG_CAP, capabilityDay: { [SPEC.id]: BIG_CAP } },
      }),
    );
    expect(await gateway.status(SPEC.id, callers.admin)).toEqual({
      on: false,
      reason: 'over-budget',
    });
    expect((await gateway.run(SPEC.id, callers.admin, REQUEST)).ok).toBe(false);
    expect(provider.calls).toHaveLength(1);
  });

  it('moves to the next route on a server error and counts both attempts', async () => {
    const { gateway, provider, store } = setUp();
    provider.script.push(serverError(), 'From the fallback.');

    const run = await gateway.run(SPEC.id, callers.admin, REQUEST);
    expect(run).toMatchObject({ ok: true, route: { model: 'anthropic.fam-b', attempt: 2 } });
    expect(provider.calls).toHaveLength(2);
    expect([...store.calls.values()].map((call) => call.outcome).sort()).toEqual([
      'ok',
      'unavailable',
    ]);
  });

  it('answers unavailable when every route fails, and never throws', async () => {
    const { gateway, provider } = setUp();
    provider.script.push(serverError(), serverError());
    expect(await gateway.run(SPEC.id, callers.admin, REQUEST)).toMatchObject({
      ok: false,
      reason: 'unavailable',
    });
  });

  it('is off, and calls nothing, when the budget store cannot be reached', async () => {
    const { gateway, provider, unit } = setUp();
    unit.down = true;
    expect(await gateway.status(SPEC.id, callers.admin)).toEqual({ on: false, reason: 'off' });
    expect(await gateway.run(SPEC.id, callers.admin, REQUEST)).toMatchObject({
      ok: false,
      reason: 'off',
    });
    expect(provider.calls).toHaveLength(0);
  });

  it('refuses a request over the capability input cap without calling', async () => {
    const { gateway, provider } = setUp();
    const big: ModelRequest = {
      ...REQUEST,
      messages: [{ role: 'user', text: 'x'.repeat(10_000) }],
    };
    expect(await gateway.run(SPEC.id, callers.admin, big)).toMatchObject({
      ok: false,
      reason: 'off',
    });
    expect(provider.calls).toHaveLength(0);
  });

  it('shows the overview: keys set or not, each family problem, capabilities, spend', async () => {
    const { gateway } = setUp({ keys: { anthropic: false, bedrock: true } });
    const overview = await gateway.overview(callers.admin);
    expect(overview.keys).toEqual({ 'anthropic-api': false, 'bedrock-mantle': true });
    expect(overview.models).toEqual([
      { family: 'fam-a', problem: null },
      { family: 'fam-b', problem: null },
    ]);
    expect(overview.capabilities).toEqual([
      { id: SPEC.id, dataCategories: ['ops-report-aggregates'], status: { on: true } },
    ]);
    expect(JSON.stringify(overview)).not.toContain('test-bedrock-key');
  });
});

import type { CapabilitySpec } from './capability';
import { CapabilityRegistry, CapabilityRegistryError } from './capability-registry';

const spec = (change: Partial<CapabilitySpec> = {}): CapabilitySpec => ({
  id: 'reporting.ops-summary',
  audience: 'admin',
  task: 'write',
  maxInputTokens: 10_000,
  maxOutputTokens: 600,
  timeoutMs: 20_000,
  promptVersion: 'ops-summary-1',
  dataCategories: ['ops-report-aggregates'],
  ...change,
});

const refusal = (run: () => void) => {
  try {
    run();
  } catch (error) {
    return error instanceof CapabilityRegistryError ? error.message : 'other';
  }
  return null;
};

describe('CapabilityRegistry', () => {
  it('registers a module capability and is sealed at bootstrap', () => {
    const registry = new CapabilityRegistry();
    registry.register('reporting', [spec()]);
    registry.onApplicationBootstrap();
    expect(registry.ids()).toEqual(['reporting.ops-summary']);
    expect(registry.get('reporting.ops-summary')?.dataCategories).toEqual([
      'ops-report-aggregates',
    ]);
    expect(refusal(() => registry.register('delivery', []))).toMatch(/sealed/);
  });

  it('refuses another module id, platform as owner and a capability registered twice', () => {
    const registry = new CapabilityRegistry();
    expect(refusal(() => registry.register('delivery', [spec()]))).toMatch(/starts with its owner/);
    expect(
      refusal(() => registry.register('platform', [spec({ id: 'platform.x' })])),
    ).not.toBeNull();
    registry.register('reporting', [spec()]);
    expect(refusal(() => registry.register('reporting', [spec()]))).toMatch(/twice/);
  });

  it('refuses tools, an unknown data category, audience or task, and caps out of range', () => {
    const registry = new CapabilityRegistry();
    for (const bad of [
      { tools: [] } as never,
      { dataCategories: ['recipient-contact'] } as never,
      { dataCategories: [] },
      { audience: 'courier' } as never,
      { task: 'chat' } as never,
      { maxInputTokens: 100_001 },
      { maxOutputTokens: 4_001 },
      { timeoutMs: 60_001 },
    ]) {
      expect(refusal(() => registry.register('reporting', [spec(bad)]))).toMatch(
        /invalid capability/,
      );
    }
  });
});

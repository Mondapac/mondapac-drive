import { describe, expect, it } from 'vitest';
import { AI_PATHS, aiFrom, aiValue } from './ai-state.ts';
import { displayOf, valueOf } from './units.ts';

const leaves = (values: Record<string, unknown>) => (path: string) => values[path];

describe('Settings > AI state (handoff 84)', () => {
  it('starts with every Drive capability off, caps at 0 and no model (the file defaults)', () => {
    const state = aiFrom(leaves({}));
    expect(state.on).toEqual({
      'reporting.ops-summary': false,
      'delivery.delay-explanation': false,
      'assistant.delivery-summary': false,
      'assistant.reply-draft': false,
    });
    expect(state.day).toEqual({
      'reporting.ops-summary': '0.00',
      'delivery.delay-explanation': '0.00',
      'assistant.delivery-summary': '0.00',
      'assistant.reply-draft': '0.00',
    });
    expect(state.models).toEqual(['', '', '']);
    expect(aiValue(state, AI_PATHS.capabilities)).toEqual({});
    expect(aiValue(state, AI_PATHS.capabilityDay)).toEqual({});
    expect(aiValue(state, AI_PATHS.models)).toEqual([]);
  });

  it('reads and writes switches, dollar caps and models in order', () => {
    const state = aiFrom(
      leaves({
        [AI_PATHS.capabilities]: { 'reporting.ops-summary': true },
        [AI_PATHS.capabilityDay]: { 'reporting.ops-summary': 1_500_000 },
        [AI_PATHS.models]: ['claude-haiku-5-5'],
      }),
    );
    expect(state.day['reporting.ops-summary']).toBe('1.50');
    const next = { ...state, models: ['claude-haiku-5-5', 'claude-sonnet-5-5', ''] };
    expect(aiValue(next, AI_PATHS.capabilities)).toEqual({ 'reporting.ops-summary': true });
    expect(aiValue(next, AI_PATHS.capabilityDay)).toEqual({ 'reporting.ops-summary': 1_500_000 });
    expect(aiValue(next, AI_PATHS.models)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
  });

  it('refuses a cap that is not an amount and the same model twice', () => {
    const state = aiFrom(leaves({}));
    expect(
      aiValue({ ...state, day: { 'reporting.ops-summary': 'lots' } }, AI_PATHS.capabilityDay),
    ).toBeUndefined();
    expect(aiValue({ ...state, models: ['a', 'a', ''] }, AI_PATHS.models)).toBeUndefined();
  });

  it('reads and writes each capability route list and the route kinds allowed outside (package 85)', () => {
    const state = aiFrom(
      leaves({
        [AI_PATHS.outside]: ['anthropic-api'],
        [AI_PATHS.routes]: {
          'reporting.ops-summary': ['bedrock-mantle/anthropic.claude-haiku-5-5'],
        },
      }),
    );
    expect(state.outside).toEqual({
      'bedrock-mantle': false,
      'anthropic-api': true,
      'openai-api': false,
      'gemini-api': false,
    });
    expect(state.routes['reporting.ops-summary']).toEqual([
      'bedrock-mantle/anthropic.claude-haiku-5-5',
      '',
      '',
    ]);
    expect(state.routes['delivery.delay-explanation']).toEqual(['', '', '']);
    const next = {
      ...state,
      outside: { ...state.outside, 'gemini-api': true },
      routes: {
        ...state.routes,
        'delivery.delay-explanation': ['', 'gemini-api/gemini-3.8-flash', ''],
      },
    };
    expect(aiValue(next, AI_PATHS.outside)).toEqual(['anthropic-api', 'gemini-api']);
    expect(aiValue(next, AI_PATHS.routes)).toEqual({
      'reporting.ops-summary': ['bedrock-mantle/anthropic.claude-haiku-5-5'],
      'delivery.delay-explanation': ['gemini-api/gemini-3.8-flash'],
    });
    expect(
      aiValue(
        { ...state, routes: { 'reporting.ops-summary': ['a/b', 'a/b', ''] } },
        AI_PATHS.routes,
      ),
    ).toBeUndefined();
  });

  it('shows micro-dollars as dollars and back, never through a float', () => {
    expect(displayOf('usd', 2_000_000, 'USD')).toBe('2.00');
    expect(displayOf('usd', 1_500, 'USD')).toBe('0.0015');
    expect(valueOf('usd', '2.5', 'USD')).toBe(2_500_000);
    expect(valueOf('usd', '0.0000001', 'USD')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { COMMS_PATHS, commsFrom, commsValue, type CommsState } from './settings-state.ts';

const empty = commsFrom(() => undefined);
const withState = (over: Partial<CommsState>): CommsState => ({ ...empty, ...over });

describe('Settings > Calls and chat state (handoff 90)', () => {
  it('reads and writes the lists and quick replies, keeping their order', () => {
    const values: Record<string, unknown> = {
      [COMMS_PATHS.poolNumbers]: ['+999000000001'],
      [COMMS_PATHS.dialablePrefixes]: ['+9990', '+9991'],
      [COMMS_PATHS.blockedWords]: ['rude', 'worse'],
      [COMMS_PATHS.quickReplies]: {
        courier: { en: ["I'm outside", "Can't find the address"] },
        recipient: { en: ['Coming down'] },
      },
    };
    const state = commsFrom((path) => values[path]);
    for (const path of Object.values(COMMS_PATHS)) {
      expect(commsValue(state, path)).toEqual(values[path]);
    }
  });

  it('tidies typed numbers and refuses local or repeated ones', () => {
    const value = (poolNumbers: string) =>
      commsValue(withState({ poolNumbers }), COMMS_PATHS.poolNumbers);
    expect(value('+999 000 (000) 001\n\n')).toEqual(['+999000000001']);
    expect(value('0400000000')).toBeUndefined();
    expect(value('+999000000001\n+999000000001')).toBeUndefined();
  });

  it('takes dialable prefixes with + and digits, once each', () => {
    const value = (dialablePrefixes: string) =>
      commsValue(withState({ dialablePrefixes }), COMMS_PATHS.dialablePrefixes);
    expect(value('+999 0\n\n+9991')).toEqual(['+9990', '+9991']);
    expect(value('')).toEqual([]);
    expect(value('09')).toBeUndefined();
    expect(value('+99a')).toBeUndefined();
    expect(value('+9990\n+9990')).toBeUndefined();
  });

  it('refuses a quick reply language that is wrong, twice or empty', () => {
    const value = (...courier: { language: string; text: string }[]) =>
      commsValue(withState({ quickReplies: { courier, recipient: [] } }), COMMS_PATHS.quickReplies);
    expect(value({ language: 'fa', text: 'x' })).toEqual({ courier: { fa: ['x'] }, recipient: {} });
    expect(value({ language: '', text: 'x' })).toBeUndefined();
    expect(value({ language: 'en', text: ' ' })).toBeUndefined();
    expect(value({ language: 'en', text: 'a' }, { language: 'en', text: 'b' })).toBeUndefined();
  });
});

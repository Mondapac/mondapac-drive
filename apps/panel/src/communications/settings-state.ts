// Settings > Calls and chat (handoff 90): the editor's state for the structured leaves (pool
// numbers, blocked words, quick replies per audience and language) and the API values back. Lists
// are edited as text, one entry per line; a quick reply's line number is its place in the list.

export const COMMS_PATHS = {
  poolNumbers: 'communications.masking.poolNumbers',
  dialablePrefixes: 'communications.masking.dialablePrefixes',
  blockedWords: 'communications.chat.blockedWords',
  quickReplies: 'communications.chat.quickReplies',
} as const;

export const AUDIENCES = ['courier', 'recipient'] as const;
export type Audience = (typeof AUDIENCES)[number];

export interface ReplyRow {
  readonly language: string;
  /** One quick reply per line. */
  readonly text: string;
}

export interface CommsState {
  readonly poolNumbers: string;
  readonly dialablePrefixes: string;
  readonly blockedWords: string;
  readonly quickReplies: Readonly<Record<Audience, readonly ReplyRow[]>>;
}

const E164 = /^\+[1-9]\d{6,14}$/u;
const PREFIX = /^\+\d+$/u;
const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/u;

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

export const linesOf = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

export function commsFrom(get: (path: string) => unknown): CommsState {
  const replies = record(get(COMMS_PATHS.quickReplies));
  const rows = (audience: Audience): ReplyRow[] =>
    Object.entries(record(replies[audience])).map(([language, list]) => ({
      language,
      text: strings(list).join('\n'),
    }));
  return {
    poolNumbers: strings(get(COMMS_PATHS.poolNumbers)).join('\n'),
    dialablePrefixes: strings(get(COMMS_PATHS.dialablePrefixes)).join('\n'),
    blockedWords: strings(get(COMMS_PATHS.blockedWords)).join('\n'),
    quickReplies: { courier: rows('courier'), recipient: rows('recipient') },
  };
}

/**
 * The API value of one leaf, or undefined when the text does not make one: a pool number that is
 * not in international form or is twice; a language tag that is wrong or twice, or without a reply.
 */
export function commsValue(state: CommsState, path: string): unknown {
  switch (path) {
    case COMMS_PATHS.poolNumbers: {
      const numbers = linesOf(state.poolNumbers).map((line) => line.replace(/[\s()-]/gu, ''));
      const good = numbers.every((number) => E164.test(number));
      return good && new Set(numbers).size === numbers.length ? numbers : undefined;
    }
    case COMMS_PATHS.dialablePrefixes: {
      const prefixes = linesOf(state.dialablePrefixes).map((line) => line.replace(/[\s()-]/gu, ''));
      const good = prefixes.every((prefix) => PREFIX.test(prefix));
      return good && new Set(prefixes).size === prefixes.length ? prefixes : undefined;
    }
    case COMMS_PATHS.blockedWords:
      return [...new Set(linesOf(state.blockedWords))];
    case COMMS_PATHS.quickReplies: {
      const value: Record<string, Record<string, string[]>> = {};
      for (const audience of AUDIENCES) {
        const languages: Record<string, string[]> = {};
        for (const row of state.quickReplies[audience]) {
          const language = row.language.trim();
          const replies = linesOf(row.text);
          if (!LANGUAGE.test(language) || language in languages || replies.length === 0) {
            return undefined;
          }
          languages[language] = replies;
        }
        value[audience] = languages;
      }
      return value;
    }
    default:
      return undefined;
  }
}

/** The id of a leaf's messages (`settings.comms.label.<id>` and `.error.<id>`). */
export const COMMS_IDS: Readonly<Record<string, string>> = {
  [COMMS_PATHS.poolNumbers]: 'pool-numbers',
  [COMMS_PATHS.dialablePrefixes]: 'dialable-prefixes',
  [COMMS_PATHS.blockedWords]: 'blocked-words',
  [COMMS_PATHS.quickReplies]: 'quick-replies',
};

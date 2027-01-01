// The chat filter (handoff 90, SafeChat style): blocked words become asterisks and, when the
// Market says so, contact details are hidden so two people cannot swap numbers around the mask.

export interface FilterRules {
  readonly blockedWords: readonly string[];
  readonly redactContactDetails: boolean;
}

export interface Filtered {
  readonly text: string;
  readonly filtered: boolean;
}

export const HIDDEN = '[hidden]';

const EMAIL = /[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}.-]{1,190}\.\p{L}{2,24}/gu;
const URL_WITH_SCHEME = /(?:\bhttps?:\/\/|\bwww\.)\S+/giu;
const BARE_DOMAIN =
  /(?<![\p{L}\p{N}-])(?:[\p{L}\p{N}-]{1,63}\.){1,5}(?:com|net|org|info|biz|io|co|me|app|au|nz|uk|ly|link|shop|site|xyz)(?![\p{L}\p{N}-])(?:\/\S*)?/giu;
/** Eight or more digits of any script, with the separators people write inside a number. */
const LONG_NUMBER = /\+?\p{Nd}(?:[\s().+_-]{0,3}\p{Nd}){7,}/gu;

const escape = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function blockedPattern(words: readonly string[]): RegExp | undefined {
  if (words.length === 0) return undefined;
  const list = [...words].sort((a, b) => b.length - a.length).map(escape);
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${list.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
}

export function filterText(input: string, rules: FilterRules): Filtered {
  let text = input;
  if (rules.redactContactDetails) {
    for (const pattern of [EMAIL, URL_WITH_SCHEME, BARE_DOMAIN, LONG_NUMBER]) {
      text = text.replace(pattern, HIDDEN);
    }
  }
  const blocked = blockedPattern(rules.blockedWords);
  if (blocked !== undefined) {
    text = text.replace(blocked, (word) => '*'.repeat([...word].length));
  }
  return { text, filtered: text !== input };
}

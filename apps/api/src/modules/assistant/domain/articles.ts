import { minorUnitExponent } from '@mondapac-drive/shared-kernel';

// The courier help (package 103): deterministic, no model. Which articles answer in a language,
// how they rank for a question, and the {{placeholders}} filled from the Market's settings.
// The question is only compared here; nothing keeps it.

/** The order articles are listed in when there is no question. */
const TOPIC_ORDER = [
  'pay',
  'offers',
  'deliveries',
  'cold-chain',
  'proof',
  'safety',
  'account',
  'app',
] as const;
export type HelpTopic = (typeof TOPIC_ORDER)[number];

export interface HelpArticle {
  readonly id: string;
  readonly locale: string;
  readonly topic: HelpTopic;
  readonly title: string;
  readonly body: string;
  readonly keywords: readonly string[];
  readonly published: boolean;
}

/** What the placeholders stand for in one Market. Money is in minor units of `currency`. */
export interface HelpFacts {
  readonly payoutCadence: string;
  readonly payoutWeekday: number;
  readonly payoutTime: string;
  readonly minimumPayout: number;
  readonly waitingFreeMinutes: number;
  readonly waitingPerMinute: number;
  readonly waitingMaxPaidMinutes: number;
  readonly offerTimeoutSeconds: number;
  readonly maxPinAttempts: number;
  readonly chilledMaxCelsius: number;
  readonly frozenMaxCelsius: number;
  readonly supportPhone: string;
  readonly currency: string;
  /** The Market's default locale (`language-REGION`): the fallback language and the formats. */
  readonly defaultLocale: string;
}

export interface ShownArticle {
  readonly id: string;
  readonly topic: HelpTopic;
  readonly title: string;
  readonly body: string;
}

const languageOf = (tag: string): string => tag.split('-', 1)[0]!.toLowerCase();

/**
 * The published articles of the asked language, one per id (the exact tag wins); when none is
 * published in it, those of the Market's default language.
 */
export function articlesIn(
  articles: readonly HelpArticle[],
  locale: string | undefined,
  defaultLocale: string,
): HelpArticle[] {
  const published = articles.filter((article) => article.published);
  for (const tag of [locale ?? defaultLocale, defaultLocale]) {
    const language = languageOf(tag);
    const found = new Map<string, HelpArticle>();
    const rank = (article: HelpArticle): number =>
      article.locale.toLowerCase() === tag.toLowerCase()
        ? 2
        : article.locale.toLowerCase() === language
          ? 1
          : 0;
    for (const article of published) {
      if (languageOf(article.locale) !== language) continue;
      const other = found.get(article.id);
      if (other === undefined || rank(article) > rank(other)) found.set(article.id, article);
    }
    if (found.size > 0) return [...found.values()];
  }
  return [];
}

const region = (tag: string): string | undefined => /-([A-Z]{2}|[0-9]{3})(?:-|$)/.exec(tag)?.[1];

function moneyText(minor: number, currency: string, locale: string): string {
  const digits = minorUnitExponent(currency);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(minor / 10 ** digits);
}

/**
 * Fills the {{placeholders}} of a text for an article written in `locale`; money in the Market's
 * currency, formatted for that language in the Market's region. An unknown name stays as is.
 */
export function fillPlaceholders(text: string, facts: HelpFacts, locale: string): string {
  const place = region(facts.defaultLocale);
  const format =
    region(locale) === undefined && place !== undefined ? `${locale}-${place}` : locale;
  const money = (minor: number) => moneyText(minor, facts.currency, format);
  const values = new Map<string, string>([
    ['payoutCadence', facts.payoutCadence],
    ['payoutWeekday', String(facts.payoutWeekday)],
    ['payoutTime', facts.payoutTime],
    ['minimumPayout', money(facts.minimumPayout)],
    ['waitingFreeMinutes', String(facts.waitingFreeMinutes)],
    ['waitingPerMinute', money(facts.waitingPerMinute)],
    ['waitingMaxPaidMinutes', String(facts.waitingMaxPaidMinutes)],
    ['offerTimeoutSeconds', String(facts.offerTimeoutSeconds)],
    ['maxPinAttempts', String(facts.maxPinAttempts)],
    ['chilledMaxCelsius', String(facts.chilledMaxCelsius)],
    ['frozenMaxCelsius', String(facts.frozenMaxCelsius)],
    ['supportPhone', facts.supportPhone],
  ]);
  return text.replace(/\{\{([A-Za-z]+)\}\}/g, (all, name: string) => values.get(name) ?? all);
}

/** Lower case without accents, and one spelling of the Arabic and Persian yeh and kaf. */
const normalised = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9');

/** The words of a text: runs of letters and digits of at least 2 characters. */
export function wordsOf(text: string): string[] {
  return normalised(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => [...word].length >= 2);
}

/** Scripts written without spaces: a word is looked for inside the text. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/u;

/** A word of 3 characters or more also matches a longer word it starts (`pay`, `payout`). */
function matches(word: string, field: readonly string[]): boolean {
  if (UNSPACED.test(word)) return field.some((other) => other.includes(word));
  return field.some((other) => ([...word].length >= 3 ? other.startsWith(word) : other === word));
}

const byTopicThenTitle = (a: ShownArticle, b: ShownArticle): number =>
  TOPIC_ORDER.indexOf(a.topic) - TOPIC_ORDER.indexOf(b.topic) ||
  a.title.localeCompare(b.title) ||
  a.id.localeCompare(b.id);

/** A question is compared by at most this many distinct words. */
export const MAX_QUESTION_WORDS = 20;

interface PreparedArticle {
  readonly shown: ShownArticle;
  readonly keywords: readonly string[];
  readonly title: readonly string[];
  readonly body: readonly string[];
}

// Filled and split once per article of a settings version: a new version has new article
// objects, and the facts are checked in case only they changed. Nothing of a question is kept.
const prepared = new WeakMap<HelpArticle, { facts: string; value: PreparedArticle }>();

function prepare(article: HelpArticle, facts: HelpFacts, factsKey: string): PreparedArticle {
  const cached = prepared.get(article);
  if (cached?.facts === factsKey) return cached.value;
  const shown = {
    id: article.id,
    topic: article.topic,
    title: fillPlaceholders(article.title, facts, article.locale),
    body: fillPlaceholders(article.body, facts, article.locale),
  };
  const words = (text: string) => [...new Set(wordsOf(text))];
  const value = {
    shown,
    keywords: words(article.keywords.join(' ')),
    title: words(shown.title),
    body: words(shown.body),
  };
  prepared.set(article, { facts: factsKey, value });
  return value;
}

/**
 * What the courier sees. Without a question: every article, by topic then title. With one: those
 * matching its words (keywords x3, title x2, body x1), best first, at most `maxResults`.
 */
export function helpArticles(input: {
  readonly articles: readonly HelpArticle[];
  readonly locale: string | undefined;
  readonly question: string;
  readonly maxResults: number;
  readonly facts: HelpFacts;
}): ShownArticle[] {
  const { facts } = input;
  const factsKey = JSON.stringify(facts);
  const chosen = articlesIn(input.articles, input.locale, facts.defaultLocale).map((article) =>
    prepare(article, facts, factsKey),
  );
  if (input.question.trim() === '') {
    return chosen.map((item) => item.shown).sort(byTopicThenTitle);
  }
  const words = [...new Set(wordsOf(input.question))].slice(0, MAX_QUESTION_WORDS);
  return chosen
    .map(({ shown, keywords, title, body }) => {
      const score = words.reduce(
        (sum, word) =>
          sum +
          (matches(word, keywords) ? 3 : 0) +
          (matches(word, title) ? 2 : 0) +
          (matches(word, body) ? 1 : 0),
        0,
      );
      return { shown, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || byTopicThenTitle(a.shown, b.shown))
    .slice(0, input.maxResults)
    .map((item) => item.shown);
}

// Settings > Assistant (package 103): the editor's state for the reply languages and the courier
// knowledge base (`assistant.articles`), and the API values back. The limits mirror the API's;
// the API checks every value again.

export const ASSISTANT_PATHS = {
  languages: 'assistant.copilot.replyLanguages',
  articles: 'assistant.articles',
} as const;

export const TOPICS = [
  'pay',
  'offers',
  'deliveries',
  'cold-chain',
  'proof',
  'safety',
  'account',
  'app',
] as const;
export type Topic = (typeof TOPICS)[number];

/** The placeholders the server fills from the Market's settings when a courier reads. */
export const PLACEHOLDERS = [
  'payoutCadence',
  'payoutWeekday',
  'payoutTime',
  'minimumPayout',
  'waitingFreeMinutes',
  'waitingPerMinute',
  'waitingMaxPaidMinutes',
  'offerTimeoutSeconds',
  'maxPinAttempts',
  'chilledMaxCelsius',
  'frozenMaxCelsius',
  'supportPhone',
] as const;

export const LIMITS = {
  articles: 200,
  id: 64,
  title: 120,
  body: 4000,
  keywords: 20,
  keyword: 40,
  languages: 10,
  /** UTF-8 bytes of all articles together (the API's MAX_ARTICLES_BYTES). */
  totalBytes: 48_000,
} as const;

const ARTICLE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const LANGUAGE_TAG = /^[a-z]{2,3}(?:-(?:[A-Z]{2}|[0-9]{3}))?$/u;
const HTML_TAG = /<\/?[A-Za-z!][^<>]*>/u;
// The API's rules (assistant-config.ts), mirrored: no web address and no phone number of the
// article's own, as a reader sees it (full-width forms folded, invisible joiners dropped).
const LINK = /https?:\/\/|www\.|[\p{L}\p{N}-]\.\p{L}{2,}(?![\p{L}\p{N}])/iu;
const PHONE = /\p{Nd}(?:[\p{Zs}\p{Pd}().\t\n]*\p{Nd}){7,}/u;

function hasContact(value: string): boolean {
  const seen = value.normalize('NFKC').replace(/\u200C|\u200D/gu, '');
  return LINK.test(seen) || PHONE.test(seen);
}

export interface Article {
  readonly id: string;
  readonly locale: string;
  readonly topic: string;
  readonly title: string;
  readonly body: string;
  readonly keywords: readonly string[];
  readonly published: boolean;
}

/** One article in the editor: `key` is the row's own (never sent), keywords are typed as text. */
export interface ArticleRow extends Omit<Article, 'keywords'> {
  readonly key: number;
  readonly keywords: string;
}

export type ArticleField = 'id' | 'locale' | 'topic' | 'title' | 'body' | 'keywords';
export type ArticleProblem =
  | 'required'
  | 'id'
  | 'duplicate'
  | 'locale'
  | 'topic'
  | 'title'
  | 'body'
  | 'html'
  | 'contact'
  | 'keywords';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** Comma-separated words (Latin, Arabic or Chinese comma), trimmed, empty ones dropped. */
export function listOf(value: string): string[] {
  return value
    .split(/[,،，\n]/u)
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

export function articlesFrom(value: unknown): readonly ArticleRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw, key) => {
    const item = record(raw);
    return {
      key,
      id: text(item['id']),
      locale: text(item['locale']),
      topic: text(item['topic']),
      title: text(item['title']),
      body: text(item['body']),
      keywords: strings(item['keywords']).join(', '),
      published: item['published'] === true,
    };
  });
}

export const languagesFrom = (value: unknown): string => strings(value).join(', ');

/** The API value of the reply languages, or undefined (none, too many, not a tag, twice). */
export function languagesValue(typed: string): readonly string[] | undefined {
  const list = listOf(typed);
  if (list.length < 1 || list.length > LIMITS.languages) return undefined;
  if (!list.every((item) => LANGUAGE_TAG.test(item))) return undefined;
  return new Set(list).size === list.length ? list : undefined;
}

export function nextKey(rows: readonly ArticleRow[]): number {
  return rows.reduce((max, row) => Math.max(max, row.key), -1) + 1;
}

export function blankArticle(key: number, locale: string): ArticleRow {
  return {
    key,
    id: '',
    locale,
    topic: 'app',
    title: '',
    body: '',
    keywords: '',
    published: false,
  };
}

/** What is wrong with one row, by field; `rows` are all of them (the id is unique per language). */
export function problemsOf(
  row: ArticleRow,
  rows: readonly ArticleRow[],
): Readonly<Partial<Record<ArticleField, ArticleProblem>>> {
  const problems: Partial<Record<ArticleField, ArticleProblem>> = {};
  const id = row.id.trim();
  const locale = row.locale.trim();
  if (id === '') problems.id = 'required';
  else if (id.length > LIMITS.id || !ARTICLE_ID.test(id)) problems.id = 'id';
  else if (
    rows.some(
      (other) => other.key !== row.key && other.id.trim() === id && other.locale.trim() === locale,
    )
  )
    problems.id = 'duplicate';
  if (locale === '') problems.locale = 'required';
  else if (!LANGUAGE_TAG.test(locale)) problems.locale = 'locale';
  if (!(TOPICS as readonly string[]).includes(row.topic)) problems.topic = 'topic';
  const title = row.title.trim();
  if (title === '') problems.title = 'required';
  else if (title.length > LIMITS.title) problems.title = 'title';
  else if (HTML_TAG.test(title)) problems.title = 'html';
  else if (hasContact(title)) problems.title = 'contact';
  const body = row.body.trim();
  if (body === '') problems.body = 'required';
  else if (body.length > LIMITS.body) problems.body = 'body';
  else if (HTML_TAG.test(body)) problems.body = 'html';
  else if (hasContact(body)) problems.body = 'contact';
  const keywords = listOf(row.keywords);
  if (keywords.length > LIMITS.keywords || keywords.some((word) => word.length > LIMITS.keyword))
    problems.keywords = 'keywords';
  return problems;
}

/** The API value, or undefined while any article has a problem. */
export function articlesValue(rows: readonly ArticleRow[]): readonly Article[] | undefined {
  if (rows.length > LIMITS.articles) return undefined;
  if (rows.some((row) => Object.keys(problemsOf(row, rows)).length > 0)) return undefined;
  const value = rows.map((row) => ({
    id: row.id.trim(),
    locale: row.locale.trim(),
    topic: row.topic,
    title: row.title.trim(),
    body: row.body.trim(),
    keywords: listOf(row.keywords),
    published: row.published,
  }));
  return articlesBytes(value) <= LIMITS.totalBytes ? value : undefined;
}

/** The UTF-8 size of the articles as the API measures it. */
export function articlesBytes(value: readonly Article[]): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/** Placeholders a text uses that the server does not fill (they reach the courier as typed). */
export function unknownPlaceholders(value: string): readonly string[] {
  const used = [...value.matchAll(/\{\{([^{}]*)\}\}/gu)].map((match) => match[1] as string);
  return [...new Set(used)].filter((name) => !(PLACEHOLDERS as readonly string[]).includes(name));
}

/** An id suggested from a title; empty for a title without Latin letters or digits. */
export function slugOf(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .slice(0, LIMITS.id)
    .replace(/^-+|-+$/gu, '');
}

export interface ArticleGroup {
  readonly locale: string;
  readonly topics: readonly { readonly topic: string; readonly rows: readonly ArticleRow[] }[];
}

/**
 * The rows by language, then topic (in the topics' order). The row being edited stays where it
 * was opened (`held`), so typing its language or changing its topic does not move it away.
 */
export function groupArticles(
  rows: readonly ArticleRow[],
  held: { readonly key: number; readonly locale: string; readonly topic: string } | null,
): readonly ArticleGroup[] {
  const placed = rows.map((row) =>
    held !== null && held.key === row.key
      ? { row, locale: held.locale, topic: held.topic }
      : { row, locale: row.locale.trim(), topic: row.topic },
  );
  const order = (topic: string) => (TOPICS as readonly string[]).indexOf(topic);
  return [...new Set(placed.map((item) => item.locale))].sort().map((locale) => {
    const own = placed.filter((item) => item.locale === locale);
    const topics = [...new Set(own.map((item) => item.topic))]
      .sort((a, b) => order(a) - order(b))
      .map((topic) => ({
        topic,
        rows: own.filter((item) => item.topic === topic).map((item) => item.row),
      }));
    return { locale, topics };
  });
}

/** A language tag's name in the panel's language, or the tag itself. */
export function languageName(tag: string, uiLocale: string): string {
  try {
    return new Intl.DisplayNames([uiLocale], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** The size of the rows as they would be saved (trimmed), for the editor's size line. */
export function sizeOf(rows: readonly ArticleRow[]): number {
  return articlesBytes(
    rows.map((row) => ({
      id: row.id.trim(),
      locale: row.locale.trim(),
      topic: row.topic,
      title: row.title.trim(),
      body: row.body.trim(),
      keywords: listOf(row.keywords),
      published: row.published,
    })),
  );
}

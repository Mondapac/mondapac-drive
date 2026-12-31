// The recipient SMS in more languages (package 81): the `notifications.sms.translations` leaf of
// the recipient texts page, as editor rows. Each language has every template (the running-late
// one is optional), the PIN sentence and the opt-out text. The API checks the texts again by the Market's rules (placeholders, no
// link or phone number of their own, at most 12 languages).

/** The SMS kinds in lifecycle order, as the Market file names them. */
export const SMS_KINDS = [
  'booked',
  'on_the_way',
  'arriving',
  'delayed',
  'delivered',
  'failed',
] as const;
export type SmsKind = (typeof SMS_KINDS)[number];

/**
 * Kinds a language may leave empty (translations saved before package 96 have none): the
 * recipient then gets the Market's own text.
 */
const OPTIONAL_KINDS: ReadonlySet<SmsKind> = new Set(['delayed']);

export const TRANSLATIONS_PATH = 'notifications.sms.translations';
/** The most languages besides the Market's own (the Market file's rule). */
export const MAX_TRANSLATIONS = 12;

/** A BCP 47 tag: language, optional script, optional region (`fa`, `zh-Hant`, `pt-BR`). */
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|[0-9]{3}))?$/u;

export interface TranslationRow {
  readonly language: string;
  readonly templates: Readonly<Record<SmsKind, string>>;
  readonly pinText: string;
  readonly optOutText: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** An empty language, to fill in. */
export function blankTranslation(): TranslationRow {
  return {
    language: '',
    templates: Object.fromEntries(SMS_KINDS.map((kind) => [kind, ''])) as Record<SmsKind, string>,
    pinText: '',
    optOutText: '',
  };
}

/** The editor's rows for an API value, in the value's order; anything else is no language. */
export function translationsFrom(value: unknown): readonly TranslationRow[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>).map(([language, raw]) => {
    const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const templates = (
      typeof item['templates'] === 'object' && item['templates'] !== null ? item['templates'] : {}
    ) as Record<string, unknown>;
    return {
      language,
      templates: Object.fromEntries(
        SMS_KINDS.map((kind) => [kind, text(templates[kind])]),
      ) as Record<SmsKind, string>,
      pinText: text(item['pinText']),
      optOutText: text(item['optOutText']),
    };
  });
}

/**
 * The API value, or undefined when a language is not a tag, is named twice, or a text is
 * empty (an empty optional one is left out). No rows is an empty object: the Market's own language only.
 */
export function translationsValue(
  rows: readonly TranslationRow[],
): Readonly<Record<string, Omit<TranslationRow, 'language'>>> | undefined {
  if (rows.length > MAX_TRANSLATIONS) return undefined;
  const seen = new Set<string>();
  const value: Record<string, Omit<TranslationRow, 'language'>> = {};
  for (const row of rows) {
    const language = row.language.trim();
    if (!LANGUAGE_TAG.test(language) || seen.has(language.toLowerCase())) return undefined;
    seen.add(language.toLowerCase());
    const kinds = SMS_KINDS.filter(
      (kind) => !OPTIONAL_KINDS.has(kind) || row.templates[kind].trim() !== '',
    );
    const texts = [...kinds.map((kind) => row.templates[kind]), row.pinText, row.optOutText];
    if (texts.some((item) => item.trim() === '')) return undefined;
    value[language] = {
      templates: Object.fromEntries(kinds.map((kind) => [kind, row.templates[kind]])) as Record<
        SmsKind,
        string
      >,
      pinText: row.pinText,
      optOutText: row.optOutText,
    };
  }
  return value;
}

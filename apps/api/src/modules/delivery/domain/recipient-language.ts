/**
 * A recipient's language as a booking names it: a BCP 47 tag of a language (2 or 3 letters), an
 * optional script (4 letters) and an optional region (2 letters or 3 digits), such as `en`,
 * `fa`, `zh-Hant`, `pt-BR` or `es-419`. Extensions, variants and private use are refused.
 */
const LANGUAGE_TAG = /^([A-Za-z]{2,3})(?:-([A-Za-z]{4}))?(?:-([A-Za-z]{2}|[0-9]{3}))?$/u;

/** The longest tag {@link LANGUAGE_TAG} admits (`abc-Abcd-123`). */
export const MAX_LANGUAGE_TAG_LENGTH = 12;

/**
 * The tag in its canonical letter case (`FA-ir` is `fa-IR`, `zh-hant` is `zh-Hant`), or
 * undefined when it is not a tag of the accepted shape. Whether a Market has texts in the
 * language is decided when an SMS is sent: an unknown language falls back to the Market's own.
 */
export function canonicalLanguageTag(raw: string): string | undefined {
  const match = LANGUAGE_TAG.exec(raw);
  if (match === null) return undefined;
  const [, language, script, region] = match;
  return [
    (language as string).toLowerCase(),
    ...(script === undefined ? [] : [script[0]!.toUpperCase() + script.slice(1).toLowerCase()]),
    ...(region === undefined ? [] : [region.toUpperCase()]),
  ].join('-');
}

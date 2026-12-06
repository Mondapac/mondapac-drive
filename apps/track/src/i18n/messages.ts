import { en, type Messages } from './en.ts';

/** Right-to-left scripts; the page sets `dir` from the locale and uses logical properties. */
const RTL = new Set(['ar', 'fa', 'he', 'ur', 'ps', 'dv', 'ckb', 'yi']);

/** The messages of a locale; English until a Market adds its language (English first). */
export function messagesFor(locale: string): Messages {
  const messages: Readonly<Record<string, Messages>> = { en };
  return messages[locale.split('-')[0] ?? 'en'] ?? en;
}

export function directionOf(locale: string): 'ltr' | 'rtl' {
  return RTL.has(locale.split('-')[0]?.toLowerCase() ?? '') ? 'rtl' : 'ltr';
}

/** Fills `{name}` placeholders; an unknown name stays as it is. */
export function format(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
}

export type { Messages };

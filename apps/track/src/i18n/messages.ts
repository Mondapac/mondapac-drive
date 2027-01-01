import { ar } from './ar.ts';
import { en, type Messages } from './en.ts';
import { fa } from './fa.ts';
import { tr } from './tr.ts';
import { ur } from './ur.ts';

/** Right-to-left scripts; the page sets `dir` from the locale and uses logical properties. */
const RTL = new Set(['ar', 'fa', 'he', 'ur', 'ps', 'dv', 'ckb', 'yi']);

/** The page's languages (package 95); the Market's setting picks which it offers. */
export const PAGE_LANGUAGES: Readonly<Record<string, Messages>> = { en, fa, ar, ur, tr };

/** The messages of a locale; English for a language the page does not have. */
export function messagesFor(locale: string): Messages {
  return PAGE_LANGUAGES[locale.split('-')[0]?.toLowerCase() ?? 'en'] ?? en;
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

import { CommunicationsDomainError } from './errors';

/**
 * A character with no place in a person's message: C0 and C1 controls other than tab and line
 * feed, bidirectional overrides and isolates, zero-width characters and the line and paragraph
 * separators (they spoof or hide text, and would split a blocked word or a number).
 */
function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a) return true;
    if (code >= 0x7f && code <= 0x9f) return true;
    // Zero-width joiner and non-joiner (200c, 200d) are ordinary in several scripts.
    if (code === 0x200b || code === 0x200e || code === 0x200f) return true;
    if (code >= 0x2028 && code <= 0x202e) return true;
    if ((code >= 0x2066 && code <= 0x2069) || code === 0xfeff) return true;
  }
  return false;
}

/** Whether every surrogate is paired (a lone one cannot be stored as UTF-8). */
function wellFormed(text: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);
}

/** Plain text a person wrote: trimmed, 1 to `max` characters. Throws `validation.failed`. */
export function parseText(value: unknown, max: number, path: string): string {
  if (typeof value === 'string') {
    const text = value.replace(/\r\n/g, '\n').trim();
    if (text.length >= 1 && text.length <= max && !hasControl(text) && wellFormed(text))
      return text;
  }
  throw new CommunicationsDomainError(
    'validation.failed',
    `${path} must be 1 to ${max} characters of text`,
  );
}

/** A provider's inbound text made storable: controls dropped, trimmed, cut to `max`. */
export function cleanInbound(value: string, max: number): string {
  const kept = [...value.replace(/\r\n/g, '\n')]
    .filter((character) => !hasControl(character) && wellFormed(character))
    .join('')
    .trim();
  const cut = kept.slice(0, max);
  return wellFormed(cut) ? cut.trim() : cut.slice(0, -1).trim();
}

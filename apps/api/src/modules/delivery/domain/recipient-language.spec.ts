import { canonicalLanguageTag } from './recipient-language';

describe('a recipient language tag (package 81)', () => {
  it.each([
    ['en', 'en'],
    ['FA', 'fa'],
    ['fa-ir', 'fa-IR'],
    ['pt-BR', 'pt-BR'],
    ['zh-hant', 'zh-Hant'],
    ['ZH-HANT-tw', 'zh-Hant-TW'],
    ['es-419', 'es-419'],
    ['fil', 'fil'],
  ])('takes %s as %s', (raw, tag) => {
    expect(canonicalLanguageTag(raw)).toBe(tag);
  });

  it.each([
    '',
    'e',
    'english',
    'en_US',
    'en-',
    '-en',
    'en-USA',
    'en-1',
    'en-US-u-ca-gregory',
    'x-private',
    'i-klingon',
    'de-DE-1996',
    ' en',
    'en\n',
    'فا',
    'en-Latn-Latn',
  ])('refuses %j', (raw) => {
    expect(canonicalLanguageTag(raw)).toBeUndefined();
  });
});

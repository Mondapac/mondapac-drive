import { AU, assistantSettings, ZZ } from '../../../../test/support/assistant-markets';
import { articlesIn, fillPlaceholders, helpArticles, wordsOf, type HelpArticle } from './articles';

const article = (id: string, locale: string, over: Partial<HelpArticle> = {}): HelpArticle => ({
  id,
  locale,
  topic: 'pay',
  title: id,
  body: 'body',
  keywords: [],
  published: true,
  ...over,
});

describe.each([AU, ZZ])('help articles in %s', (marketId) => {
  const { articles, facts } = assistantSettings.get(marketId);
  const search = (question: string, maxResults = 3, locale = 'en') =>
    helpArticles({ articles, facts, question, maxResults, locale });

  it('lists every published article by topic then title without a question', () => {
    const all = search('');
    expect(all).toHaveLength(articles.length);
    expect(all[0]!.topic).toBe('pay');
    expect(all.map((item) => item.id)).toContain('offers');
  });

  it('ranks by the words of the question and drops what does not match', () => {
    expect(search('How long to ACCEPT an offer?', 1)[0]!.id).toBe('offers');
    expect(search('waiting')[0]!.id).toBe('waiting-time-pay');
    expect(search('zzzqqq')).toEqual([]);
    expect(search('pay', 2)).toHaveLength(2);
  });

  it('falls back to the default language', () => {
    expect(search('', 3, 'fa')).toEqual(search('', 3, facts.defaultLocale));
  });

  it('fills every placeholder of the default articles from the Market', () => {
    const text = search('')
      .map((item) => `${item.title} ${item.body}`)
      .join(' ');
    expect(text).not.toMatch(/\{\{/);
    expect(text).toContain(facts.supportPhone);
    expect(text).toContain(`${facts.offerTimeoutSeconds} seconds`);
    expect(text).toContain(`${facts.maxPinAttempts} wrong`);
  });

  it('formats money from minor units in the Market currency', () => {
    const shown = fillPlaceholders('{{waitingPerMinute}}|{{minimumPayout}}|{{nope}}', facts, 'en');
    const format = new Intl.NumberFormat(`en-${facts.defaultLocale.split('-')[1]}`, {
      style: 'currency',
      currency: facts.currency,
    });
    const digits = format.resolvedOptions().maximumFractionDigits!;
    expect(shown).toBe(
      [
        format.format(facts.waitingPerMinute / 10 ** digits),
        format.format(facts.minimumPayout / 10 ** digits),
        '{{nope}}',
      ].join('|'),
    );
  });
});

describe('languages and words', () => {
  const list = [
    article('a', 'en'),
    article('a', 'en-AU'),
    article('a', 'fa'),
    article('b', 'fa', { published: false }),
    article('c', 'en'),
  ];

  it('takes the asked language, one article per id, the exact tag first', () => {
    expect(articlesIn(list, 'fa-IR', 'en-AU').map((item) => item.locale)).toEqual(['fa']);
    expect(articlesIn(list, 'en-AU', 'en-AU').map((item) => item.locale)).toEqual(['en-AU', 'en']);
    expect(articlesIn(list, undefined, 'en-ZZ').map((item) => item.id)).toEqual(['a', 'c']);
    expect(articlesIn(list, 'zh', 'fa-ZZ').map((item) => item.id)).toEqual(['a']);
  });

  it('ignores case, accents and the spelling of Arabic yeh and kaf', () => {
    expect(wordsOf('Café, a PIN!')).toEqual(['cafe', 'pin']);
    expect(wordsOf('\u064A\u0643')).toEqual(wordsOf('\u06CC\u06A9'));
  });

  it('weighs keywords over the title over the body', () => {
    const facts = assistantSettings.get(AU).facts;
    const found = helpArticles({
      articles: [
        article('in-body', 'en', { body: 'refund' }),
        article('in-title', 'en', { title: 'refund' }),
        article('in-keywords', 'en', { keywords: ['refund'] }),
      ],
      facts,
      locale: 'en',
      question: 'refund',
      maxResults: 5,
    });
    expect(found.map((item) => item.id)).toEqual(['in-keywords', 'in-title', 'in-body']);
  });

  it('compares at most 20 distinct words of a question', () => {
    const facts = assistantSettings.get(AU).facts;
    const filler = Array.from({ length: 20 }, (_, i) => `word${i}`).join(' ');
    const ask = (question: string) =>
      helpArticles({
        articles: [article('refund', 'en', { keywords: ['refund'] })],
        facts,
        locale: 'en',
        question,
        maxResults: 5,
      });
    expect(ask(`${filler} refund`)).toEqual([]);
    expect(ask(`refund ${filler}`)).toHaveLength(1);
  });
});

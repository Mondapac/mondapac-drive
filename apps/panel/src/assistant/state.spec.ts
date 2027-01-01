import { describe, expect, it } from 'vitest';
import { AI_CAPABILITIES } from '../settings/ai-state.ts';
import {
  articlesFrom,
  articlesValue,
  blankArticle,
  groupArticles,
  languagesValue,
  listOf,
  problemsOf,
  slugOf,
  unknownPlaceholders,
  LIMITS,
} from './state.ts';

const stored = [
  {
    id: 'pay-day',
    locale: 'en',
    topic: 'pay',
    title: 'When am I paid?',
    body: 'Payouts run {{payoutCadence}}.',
    keywords: ['pay', 'payout'],
    published: true,
  },
  {
    id: 'pay-day',
    locale: 'fa',
    topic: 'pay',
    title: 'پرداخت',
    body: 'متن',
    keywords: [],
    published: false,
  },
];

describe('assistant settings state', () => {
  it('round-trips the stored articles; one id may serve two languages', () => {
    expect(articlesValue(articlesFrom(stored))).toEqual(stored);
    expect(articlesFrom(null)).toEqual([]);
  });

  it.each([
    [{ id: 'Pay Day' }, { id: 'id' }],
    [{ id: '' }, { id: 'required' }],
    [{ locale: 'english' }, { locale: 'locale' }],
    [{ topic: 'money' }, { topic: 'topic' }],
    [{ title: 'x'.repeat(LIMITS.title + 1) }, { title: 'title' }],
    [{ body: 'x'.repeat(LIMITS.body + 1) }, { body: 'body' }],
    [{ body: '<b>bold</b>' }, { body: 'html' }],
    [{ body: 'See https://pay.test/a' }, { body: 'contact' }],
    [{ body: 'See www.example' }, { body: 'contact' }],
    [{ title: 'Go to x.com' }, { title: 'contact' }],
    [{ body: 'Ring +61 (04) 1234-5678' }, { body: 'contact' }],
    [{ body: 'Call 12345678' }, { body: 'contact' }],
    [{ body: 'Call 0412.345.678' }, { body: 'contact' }],
    [{ body: 'شماره ۰۴۱۲۳۴۵۶۷۸' }, { body: 'contact' }],
    [{ keywords: 'x'.repeat(LIMITS.keyword + 1) }, { keywords: 'keywords' }],
  ])('flags %j', (patch, problem) => {
    const rows = articlesFrom(stored);
    const row = { ...rows[0]!, ...patch };
    expect(problemsOf(row, [row, rows[1]!])).toEqual(problem);
    expect(articlesValue([row, rows[1]!])).toBeUndefined();
  });

  it('allows placeholders, short numbers and abbreviations', () => {
    const [first] = articlesFrom(stored);
    const body = 'Call {{supportPhone}} within 1234567 s, e.g. at 3.30. Keep it cold.';
    expect(problemsOf({ ...first!, body }, [first!])).toEqual({});
  });

  it('flags the same id twice in a language, and too many articles', () => {
    const [first] = articlesFrom(stored);
    const twin = { ...first!, key: 9 };
    expect(problemsOf(twin, [first!, twin]).id).toBe('duplicate');
    const many = Array.from({ length: LIMITS.articles + 1 }, (_, key) => ({
      ...first!,
      key,
      id: `a-${key}`,
    }));
    expect(articlesValue(many)).toBeUndefined();
  });

  it('reads comma lists in Latin and Persian, and checks the reply languages', () => {
    expect(listOf('پول، واریز, pay')).toEqual(['پول', 'واریز', 'pay']);
    expect(languagesValue('en, fa, zh-CN')).toEqual(['en', 'fa', 'zh-CN']);
    for (const bad of ['', 'English', 'en, en', 'a1']) expect(languagesValue(bad)).toBeUndefined();
  });

  it('names unknown placeholders and suggests ids', () => {
    expect(unknownPlaceholders('{{supportPhone}} {{payDay}} {{payDay}}')).toEqual(['payDay']);
    expect(slugOf('When am I paid?')).toBe('when-am-i-paid');
    expect(slugOf('پرداخت')).toBe('');
  });

  it('groups by language and topic, holding the open row in place', () => {
    const rows = [...articlesFrom(stored), blankArticle(2, 'en')];
    const typing = rows.map((row) => (row.key === 2 ? { ...row, locale: 'f' } : row));
    const groups = groupArticles(typing, { key: 2, locale: 'en', topic: 'app' });
    expect(groups.map((group) => group.locale)).toEqual(['en', 'fa']);
    expect(groups[0]!.topics.map((topic) => topic.topic)).toEqual(['pay', 'app']);
  });

  it('lists the two copilot capabilities in the AI settings', () => {
    expect(AI_CAPABILITIES).toEqual(
      expect.arrayContaining(['assistant.delivery-summary', 'assistant.reply-draft']),
    );
  });
});

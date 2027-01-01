import { readFileSync } from 'node:fs';
import path from 'node:path';
import { TEST_MARKET_CONFIG_DIRS } from '../../../test/support/test-config';
import { assistantSchema } from './assistant-config';

describe.each([
  ['AU', TEST_MARKET_CONFIG_DIRS[0]],
  ['ZZ', TEST_MARKET_CONFIG_DIRS[1]],
] as const)('the assistant section of %s', (code, dir) => {
  const file = (
    JSON.parse(readFileSync(path.join(dir, `${code}.json`), 'utf8')) as { assistant: unknown }
  ).assistant;
  const parsed = assistantSchema.parse(file);

  it('starts off', () => {
    expect(parsed.courierHelp.enabled).toBe(false);
    expect(parsed.copilot.replyLanguages).toEqual(['en']);
  });

  it('refuses a web address or a phone number in a title or a body', () => {
    const [first] = parsed.articles;
    for (const text of [
      'See https://x.test',
      'Go to www.x',
      'Refunds at mondapac-refunds.com.au',
      'Write to x.com',
      'Call 0412 345 678',
      'Call +61 (04) 1234-5678',
    ]) {
      for (const field of ['title', 'body'] as const) {
        const result = assistantSchema.safeParse({
          ...parsed,
          articles: [{ ...first!, [field]: text }],
        });
        expect([text, field, result.success]).toEqual([text, field, false]);
      }
    }
    const fine = { ...first!, body: 'Call {{supportPhone}}, e.g. after 15 minutes at 5 degrees.' };
    expect(assistantSchema.safeParse({ ...parsed, articles: [fine] }).success).toBe(true);
  });

  it('refuses HTML, a duplicate article and articles too large for one change', () => {
    const [first] = parsed.articles;
    for (const articles of [
      [{ ...first!, body: '<b>bold</b>' }],
      [first!, first!],
      Array.from({ length: 20 }, (_, i) => ({ ...first!, id: `a${i}`, body: 'x'.repeat(4000) })),
    ]) {
      expect(assistantSchema.safeParse({ ...parsed, articles }).success).toBe(false);
    }
  });
});

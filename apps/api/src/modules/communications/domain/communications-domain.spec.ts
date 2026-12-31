import { Temporal } from '@mondapac-drive/shared-kernel';
import { TEST_MARKETS, testAppConfig, testMarketId } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { codeUsable, outcomeOf, statusAt, type Call } from './call';
import { quickRepliesFor } from './chat';
import { filterText, HIDDEN } from './filter';
import { allocateNumber, closingTime, e164, isDialable, isOpen } from './session';
import { cleanInbound, parseText } from './text';

const config = testAppConfig();
const markets = loadMarketConfigs(config.marketConfigDirs, config.hostedMarkets);
const NOW = Temporal.Instant.from('2031-05-01T00:00:00Z');

describe.each(TEST_MARKETS)('communications rules in market %s', (code) => {
  const market = markets.get(testMarketId(code))!;
  const { chat, masking } = market.communications;
  const rules = chat;

  it('stars blocked words as whole words, whatever their case', () => {
    const word = chat.blockedWords[0]!;
    const stars = '*'.repeat(word.length);
    expect(filterText(`${word.toUpperCase()}! ${word}ish`, rules)).toEqual({
      text: `${stars}! ${word}ish`,
      filtered: true,
    });
  });

  it.each([
    'call 0400 123 456',
    'call +61 400-123-456',
    'call ۰۴۰۰۱۲۳۴۵۶',
    'mail me: jo.bloggs+x@example.co',
    'see https://example.org/a?b=1',
    'see www.example.org',
    'see example.com/me',
  ])('hides contact details in "%s"', (text) => {
    const result = filterText(text, rules);
    expect(result.filtered).toBe(true);
    expect(result.text).toContain(HIDDEN);
    expect(result.text).not.toMatch(/\d{4}|example/);
  });

  it('leaves short numbers and ordinary text, and hides nothing when redaction is off', () => {
    const text = 'Unit 12, gate 4471, 2 bags. I am outside.';
    expect(filterText(text, rules)).toEqual({ text, filtered: false });
    expect(
      filterText('0400 123 456', { blockedWords: [], redactContactDetails: false }).filtered,
    ).toBe(false);
  });

  it('refuses a message past the Market length and cuts an inbound one', () => {
    expect(parseText('  hi  ', chat.maxLength, 'body')).toBe('hi');
    for (const bad of ['', '   ', 'x'.repeat(chat.maxLength + 1), 'a\u0007b', 'a‮b']) {
      expect(() => parseText(bad, chat.maxLength, 'body')).toThrow('body must be');
    }
    expect(cleanInbound(`a\u0007${'x'.repeat(chat.maxLength)}`, chat.maxLength)).toHaveLength(
      chat.maxLength,
    );
  });

  it('gives the reader language of the quick replies, else the Market default', () => {
    const list = quickRepliesFor(chat.quickReplies.courier, 'xx', market.defaultLocale);
    expect(list).toEqual(chat.quickReplies.courier['en']);
    expect(quickRepliesFor({ fa: ['سلام'] }, 'fa-IR', market.defaultLocale)).toEqual(['سلام']);
  });

  it('keeps a conversation open for the Market minutes after the delivery ends', () => {
    const minutes = masking.sessionMinutesAfterEnd;
    const running = closingTime({ courierId: 'c', endedAt: null }, minutes, NOW);
    expect(isOpen(running, NOW)).toBe(true);
    const ended = closingTime({ courierId: 'c', endedAt: NOW }, minutes, NOW);
    expect(isOpen(ended, NOW.add({ minutes: minutes - 1 }))).toBe(true);
    expect(isOpen(ended, NOW.add({ minutes }))).toBe(false);
    expect(isOpen(closingTime({ courierId: null, endedAt: null }, minutes, NOW), NOW)).toBe(false);
  });

  it('allocates a pool number no open session of the recipient has, keeping its own', () => {
    const pool = ['+1000000001', '+1000000002', '+1000000003'];
    const id = '01990000-0000-7000-8000-000000000001';
    const first = allocateNumber(pool, new Set(), null, id)!;
    expect(pool).toContain(first);
    expect(allocateNumber(pool, new Set(), null, id)).toBe(first);
    expect(allocateNumber(pool, new Set([first]), null, id)).not.toBe(first);
    expect(allocateNumber(pool, new Set(), pool[1]!, id)).toBe(pool[1]);
    expect(allocateNumber(pool, new Set(pool), null, id)).toBeNull();
    expect(allocateNumber([], new Set(), pool[0]!, id)).toBeNull();
    // Different deliveries start at different places.
    const spread = new Set(
      Array.from({ length: 30 }, (_, n) => allocateNumber(pool, new Set(), null, `${id}${n}`)),
    );
    expect(spread.size).toBe(pool.length);
  });

  it('masks only E.164 numbers of the Market calling codes and dialable prefixes', () => {
    const codes = market.notifications.sms.allowedCallingCodes;
    const prefixes = masking.dialablePrefixes;
    expect(isDialable(e164(`${prefixes[0]} 00 000 000`), codes, prefixes)).toBe(true);
    expect(isDialable(e164(`+${codes[0]} 190 000 000`), codes, prefixes)).toBe(
      prefixes.some((prefix) => `+${codes[0]}190000000`.startsWith(prefix)),
    );
    expect(isDialable(e164('0400 000 000'), codes, prefixes)).toBe(false);
    expect(isDialable(e164('+1900 555 0000'), codes, prefixes)).toBe(false);
    expect(isDialable(e164(`${prefixes[0]}00000000`), codes, [])).toBe(false);
    for (const number of masking.poolNumbers) {
      expect(codes.some((entry) => number.startsWith(`+${entry}`))).toBe(true);
    }
  });

  it('lets a code work once, on its number, for the Market seconds', () => {
    const call = {
      codeHash: 'h',
      codeUsedAt: null,
      codeExpiresAt: NOW.add({ seconds: masking.callCodeSeconds }),
      poolNumber: '+1000000001',
      status: 'requested',
    } as Call;
    const late = NOW.add({ seconds: masking.callCodeSeconds });
    expect(codeUsable(call, '+1000000001', NOW)).toBe(true);
    expect(codeUsable(call, '+1000000002', NOW)).toBe(false);
    expect(codeUsable(call, '+1000000001', late)).toBe(false);
    expect(codeUsable({ ...call, codeUsedAt: NOW }, '+1000000001', NOW)).toBe(false);
    expect(statusAt(call, late)).toBe('expired');
    expect(['completed', 'busy', 'canceled'].map(outcomeOf)).toEqual([
      'completed',
      'missed',
      'failed',
    ]);
  });
});

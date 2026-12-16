import { loadMarketConfigs } from './market-config';
import { notificationsSchema } from './notifications-section';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../test/support/test-config';

// The `notifications` section of a Market file: a template names only known placeholders and the
// retry bounds are consistent, so a bad file stops the Region Stack at start-up.

const VALID = {
  webhooks: {
    maxAttempts: 8,
    firstRetrySeconds: 30,
    maxRetrySeconds: 3600,
    rotationOverlapMinutes: 1440,
  },
  sms: {
    senderId: 'Example',
    optOutText: 'Reply STOP to opt out',
    maxAttempts: 5,
    allowedCallingCodes: ['64'],
    templates: {
      booked: 'Booked {reference}: {trackingUrl}',
      on_the_way: 'On the way: {trackingUrl}',
      arriving: 'Almost there {reference}: {trackingUrl}',
      delivered: 'Delivered {reference}',
      failed: 'Not delivered {reference}',
    },
    pinText: 'PIN {pin}.',
    trackingPageUrl: 'https://track.example.com/t/{token}',
    language: 'en',
    arriving: { enabled: false, radiusMetres: 500 },
  },
  push: { offerTitle: 'New offer', offerBody: 'New offer, expires in {seconds} s' },
};

const withSms = (sms: Record<string, unknown>) => ({ ...VALID, sms: { ...VALID.sms, ...sms } });

const withPush = (push: Record<string, unknown>) => ({
  ...VALID,
  push: { ...VALID.push, ...push },
});

const withTemplate = (booked: string) => ({
  ...VALID,
  sms: { ...VALID.sms, templates: { ...VALID.sms.templates, booked } },
});

/** The texts of one more language, complete. */
const FA = {
  templates: {
    booked: 'ثبت شد {reference} {trackingUrl}',
    on_the_way: 'در راه {trackingUrl}',
    arriving: 'نزدیک است {trackingUrl}',
    delivered: 'تحویل شد {reference}',
    failed: 'تحویل نشد {reference}',
  },
  pinText: 'رمز {pin}',
  optOutText: 'لغو با STOP',
};

const withTranslations = (translations: Record<string, unknown>) => withSms({ translations });

describe('notifications section of a Market file', () => {
  it('accepts a complete section', () => {
    expect(notificationsSchema.safeParse(VALID).success).toBe(true);
  });

  it.each(TEST_MARKET_IDS)('holds the arriving SMS and the language in %s', (marketId) => {
    const config = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, [marketId]).get(marketId)!;
    const { sms } = config.notifications;
    expect(sms.templates.arriving.length).toBeGreaterThan(0);
    expect(sms.language).toMatch(/^[a-z]{2,3}/);
    // A new SMS costs money: off in the real Market, on in the synthetic one so tests run it.
    expect(sms.arriving).toEqual(
      marketId === 'AU'
        ? { enabled: false, radiusMetres: 500 }
        : { enabled: true, radiusMetres: 300 },
    );
  });

  it.each([
    ['one more language', withTranslations({ fa: FA })],
    ['a language with a region and a script', withTranslations({ 'pt-BR': FA, 'zh-Hant': FA })],
    ['no translations', withTranslations({})],
    [
      'the arriving SMS on at the bounds',
      withSms({ arriving: { enabled: true, radiusMetres: 100 } }),
    ],
    ['the widest arriving radius', withSms({ arriving: { enabled: true, radiusMetres: 5000 } })],
  ])('accepts %s', (_name, section) => {
    expect(notificationsSchema.safeParse(section).success).toBe(true);
  });

  it('accepts an E.164 sender number', () => {
    const section = { ...VALID, sms: { ...VALID.sms, senderId: '+61400000000' } };
    expect(notificationsSchema.safeParse(section).success).toBe(true);
  });

  it.each([
    ['an unknown placeholder', withTemplate('Hi {name}')],
    ['an unpaired brace', withTemplate('Booked {reference')],
    ['a control character', withTemplate('Booked\n{reference}')],
    ['a missing template', { ...VALID, sms: { ...VALID.sms, templates: { booked: 'x' } } }],
    [
      'a sender id over 11 characters',
      { ...VALID, sms: { ...VALID.sms, senderId: 'MondapacDrive' } },
    ],
    [
      'a retry cap below the first retry',
      {
        ...VALID,
        webhooks: { ...VALID.webhooks, firstRetrySeconds: 60, maxRetrySeconds: 30 },
      },
    ],
    ['zero webhook attempts', { ...VALID, webhooks: { ...VALID.webhooks, maxAttempts: 0 } }],
    [
      'a rotation overlap over 7 days',
      { ...VALID, webhooks: { ...VALID.webhooks, rotationOverlapMinutes: 7 * 24 * 60 + 1 } },
    ],
    ['the PIN in a message template', withTemplate('Booked {reference} PIN {pin}')],
    ['a PIN text without {pin}', withSms({ pinText: 'Your PIN' })],
    ['a PIN text naming {pin} twice', withSms({ pinText: '{pin} {pin}' })],
    ['a PIN text naming another value', withSms({ pinText: '{pin} {trackingUrl}' })],
    ['a tracking page over http', withSms({ trackingPageUrl: 'http://track.example.com/{token}' })],
    ['a tracking page without {token}', withSms({ trackingPageUrl: 'https://track.example.com/' })],
    [
      'a tracking page with credentials',
      withSms({ trackingPageUrl: 'https://u:p@track.example.com/t/{token}' }),
    ],
    ['an offer push without {seconds}', withPush({ offerBody: 'New offer' })],
    ['an offer push naming {seconds} twice', withPush({ offerBody: '{seconds} {seconds}' })],
    ['an offer push naming an address', withPush({ offerBody: '{seconds} s to {address}' })],
    ['an offer push title naming a value', withPush({ offerTitle: 'Offer {seconds}' })],
    ['a section without push', { webhooks: VALID.webhooks, sms: VALID.sms }],
    [
      'no arriving template',
      withSms({ templates: { ...VALID.sms.templates, arriving: undefined } }),
    ],
    ['no arriving rule', withSms({ arriving: undefined })],
    ['an arriving radius below 100 m', withSms({ arriving: { enabled: true, radiusMetres: 99 } })],
    ['an arriving radius over 5 km', withSms({ arriving: { enabled: true, radiusMetres: 5001 } })],
    ['a fractional arriving radius', withSms({ arriving: { enabled: true, radiusMetres: 250.5 } })],
    ['an arriving switch as text', withSms({ arriving: { enabled: 'yes', radiusMetres: 300 } })],
    ['no language', withSms({ language: undefined })],
    ['a language that is not a tag', withSms({ language: 'english' })],
    ['a language with an extension', withSms({ language: 'en-US-u-ca-gregory' })],
    ['a translation key that is not a tag', withTranslations({ fa_IR: FA })],
    ['a language named twice', withTranslations({ fa: FA, FA: FA })],
    [
      'a translation missing a template',
      withTranslations({ fa: { ...FA, templates: { ...FA.templates, arriving: undefined } } }),
    ],
    ['a translation without a PIN text', withTranslations({ fa: { ...FA, pinText: undefined } })],
    [
      'a translation with a web address',
      withTranslations({
        fa: { ...FA, templates: { ...FA.templates, delivered: 'pay at evil.example {reference}' } },
      }),
    ],
    [
      'a translation with an invisible character',
      withTranslations({
        fa: { ...FA, templates: { ...FA.templates, delivered: 'تحویل\u200f {reference}' } },
      }),
    ],
    [
      'a translation opt-out with a web address (Hassan M1)',
      withTranslations({ fa: { ...FA, optOutText: 'لغو در pay-mondapac.co' } }),
    ],
    [
      'a translation opt-out with a phone number',
      withTranslations({ fa: { ...FA, optOutText: 'تماس +61 400 000 000' } }),
    ],
    [
      'a translation opt-out with a right-to-left override',
      withTranslations({ fa: { ...FA, optOutText: 'لغو \u202e با STOP' } }),
    ],
    [
      'a translation PIN text with a web address',
      withTranslations({ fa: { ...FA, pinText: 'رمز {pin} در evil.example' } }),
    ],
    [
      'a translation PIN text with a line break',
      withTranslations({ fa: { ...FA, pinText: 'رمز\n{pin}' } }),
    ],
    [
      'a translation longer than three UCS-2 segments (Hassan L1)',
      withTranslations({
        fa: { ...FA, templates: { ...FA.templates, delivered: `${'ت'.repeat(180)} {reference}` } },
      }),
    ],
    [
      'more than 12 translations',
      withTranslations(
        Object.fromEntries(
          ['aa', 'ab', 'ac', 'ad', 'ae', 'af', 'ag', 'ah', 'ai', 'aj', 'ak', 'al', 'am'].map(
            (tag) => [tag, FA],
          ),
        ),
      ),
    ],
  ])('refuses %s', (_name, section) => {
    expect(notificationsSchema.safeParse(section).success).toBe(false);
  });
});

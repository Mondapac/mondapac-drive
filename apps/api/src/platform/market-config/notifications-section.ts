import { z } from 'zod';

/** The recipient SMS a delivery sends, in lifecycle order (notifications module). */
export const SMS_KINDS = [
  'booked',
  'on_the_way',
  'arriving',
  'delivered',
  'failed',
  'delayed',
] as const;

/**
 * A language as a BCP 47 tag of language, optional script and optional region (`en`, `fa`,
 * `zh-Hant`, `pt-BR`, `es-419`), in any letter case. Nothing else: no extensions or private use.
 */
export const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|[0-9]{3}))?$/u;

/** Most languages besides the Market's own that the SMS texts may be translated to. */
export const MAX_SMS_TRANSLATIONS = 12;

/** The values a template may name, as `{name}`; anything else is refused at start-up. */
export const SMS_PLACEHOLDERS = ['reference', 'trackingUrl', 'newTime'] as const;

/** Room for `{newTime}` (a local clock time such as 10:45 pm). */
const TIME_ROOM = 12;

const PLACEHOLDER = /\{([^{}]*)\}/g;

/** Plain text of at most `max` characters, naming only the given placeholders. */
function textNaming(placeholders: readonly string[], max: number) {
  const known = new Set<string>(placeholders);
  return z
    .string()
    .min(1)
    .max(max)
    .refine(
      (value) => [...value].every((character) => character >= ' ' && character !== '\u007f'),
      'must not hold control characters',
    )
    .refine(
      (value) => [...value.matchAll(PLACEHOLDER)].every((match) => known.has(match[1] ?? '')),
      `may name only ${placeholders.map((name) => `{${name}}`).join(', ')}`,
    )
    .refine(
      (value) => value.replace(PLACEHOLDER, '').search(/[{}]/) === -1,
      'has an unpaired brace',
    );
}

/** A web address or a domain name (`pay.example`, `www.x`, `http:`), outside the placeholders. */
const ADDRESS = /(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b)/iu;
/** A phone number: seven or more digits, spaces, dots or dashes between them allowed. */
const PHONE = /\+?\d(?:[\s.-]?\d){6,}/u;

/**
 * One template: plain text, at most three SMS segments, naming only known placeholders. It goes
 * out under Drive's sender name, so it carries no link, domain or phone number of its own (the
 * only link is `{trackingUrl}`) and no invisible format character (a right-to-left override
 * or a zero-width space can disguise one): a phishing text cannot be set up from the panel.
 */
function plainSmsText<T extends z.ZodType<string>>(schema: T, link: string) {
  return schema
    .refine((value) => !/\p{Cf}/u.test(value), 'must not hold invisible format characters')
    .refine(
      (value) => !ADDRESS.test(value.replace(PLACEHOLDER, ' ')),
      `must not hold a web address${link}`,
    )
    .refine(
      (value) => !PHONE.test(value.replace(PLACEHOLDER, ' ')),
      'must not hold a phone number',
    );
}

const smsTemplate = plainSmsText(
  textNaming(SMS_PLACEHOLDERS, 400),
  '; {trackingUrl} is the only link',
);

/** The PIN sentence added to the booked message: it names `{pin}` exactly once. */
const pinText = plainSmsText(
  textNaming(['pin'], 80).refine(
    (value) => value.split('{pin}').length === 2,
    'must name {pin} exactly once',
  ),
  '',
);

/** The customer tracking page: an https URL with `{token}` once, in its path or query. */
const trackingPageUrl = z
  .string()
  .max(200)
  .refine((value) => value.split('{token}').length === 2, 'must name {token} exactly once')
  .refine((value) => {
    try {
      const url = new URL(value.replace('{token}', 'token'));
      return url.protocol === 'https:' && url.username === '' && url.password === '';
    } catch {
      return false;
    }
  }, 'must be an https URL without credentials');

/** The courier's offer push: a short title, and a body that names `{seconds}` exactly once. */
const offerPushBody = textNaming(['seconds'], 120).refine(
  (value) => value.split('{seconds}').length === 2,
  'must name {seconds} exactly once',
);

const smsTemplates = z.strictObject({
  booked: smsTemplate,
  on_the_way: smsTemplate,
  arriving: smsTemplate,
  delivered: smsTemplate,
  failed: smsTemplate,
  /**
   * The delay watch's message (handoff 96), naming `{newTime}`. Optional: a translation saved
   * before it existed has none, and the recipient then gets the Market's own.
   */
  delayed: smsTemplate.optional(),
});

const optOutText = z.string().min(1).max(60);

/**
 * A translation's opt-out text is set from the panel, so it is held to the templates' rules (no
 * link, phone number or invisible character; Hassan M1, package 81). The Market file's own may
 * name a number.
 */
const translatedOptOutText = plainSmsText(textNaming([], 60), '');

/** Characters of the GSM 7-bit alphabet: a message of only these fits 153 per segment. */
const GSM7 = /^[\n\r\x20-\x7E£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¡ÄÖÑÜ§¿äöñüà€]*$/u;
/** The longest reference a message shows (sms.ts MAX_SMS_REFERENCE_LENGTH) and a link's room. */
const REFERENCE_ROOM = 32;
const LINK_ROOM = 100;
/** At most three segments: 3 × 153 in GSM-7, 3 × 67 in UCS-2 (Hassan L1, package 81). */
const MAX_GSM7 = 459;
const MAX_UCS2 = 201;

/** The texts of one more language: every template, the PIN sentence and the opt-out text. */
const smsTranslation = z
  .strictObject({ templates: smsTemplates, pinText, optOutText: translatedOptOutText })
  .superRefine((texts, context) => {
    for (const [kind, template] of Object.entries(texts.templates)) {
      if (template === undefined) continue;
      const extra = kind === 'booked' ? texts.pinText.length + 1 : 0;
      const worst =
        template.replace(PLACEHOLDER, '').length +
        (template.includes('{reference}') ? REFERENCE_ROOM : 0) +
        (template.includes('{trackingUrl}') ? LINK_ROOM : 0) +
        (template.includes('{newTime}') ? TIME_ROOM : 0) +
        extra +
        1 +
        texts.optOutText.length;
      const all = `${template}${kind === 'booked' ? texts.pinText : ''}${texts.optOutText}`;
      const limit = GSM7.test(all) ? MAX_GSM7 : MAX_UCS2;
      if (worst > limit) {
        context.addIssue({
          code: 'custom',
          path: ['templates', kind],
          message: `with the PIN and opt-out texts may reach ${worst} characters; at most ${limit} fit three SMS segments`,
        });
      }
    }
  });

/**
 * The `notifications` section, owned by the notifications module: merchant webhook retries and
 * the recipient SMS of each Market. `sms.senderId` is the alphanumeric sender id (at most 11
 * characters, letters first) or an E.164 number; `optOutText` is appended to every message,
 * `pinText` to the booked one when the delivery has a PIN; `trackingPageUrl` is the customer
 * page a tracking link token opens. `push` is the courier's offer push: it names no address,
 * recipient or merchant, only the seconds left.
 */
export const notificationsSchema = z.strictObject({
  webhooks: z
    .strictObject({
      /** Attempts before a delivery is dead-lettered for an operator to re-send. */
      maxAttempts: z.number().int().min(1).max(20),
      /** The wait after the first failed attempt; doubled after each further failure. */
      firstRetrySeconds: z.number().int().min(5).max(3600),
      /** The longest wait between two attempts. */
      maxRetrySeconds: z.number().int().min(5).max(86_400),
      /**
       * After a secret rotation, how long the previous secret still signs next to the new one
       * (both `v1=` entries), so the merchant can switch its receiver. 0 ends it at once.
       */
      rotationOverlapMinutes: z
        .number()
        .int()
        .min(0)
        .max(7 * 24 * 60),
    })
    .refine((webhooks) => webhooks.maxRetrySeconds >= webhooks.firstRetrySeconds, {
      message: 'maxRetrySeconds must be at least firstRetrySeconds',
      path: ['maxRetrySeconds'],
    }),
  sms: z.strictObject({
    senderId: z.string().regex(/^(?:[A-Za-z][A-Za-z0-9 ]{0,10}|\+[1-9][0-9]{6,14})$/, {
      message: 'must be an alphanumeric sender id of up to 11 characters or an E.164 number',
    }),
    optOutText,
    maxAttempts: z.number().int().min(1).max(10),
    /** Country calling codes recipients may have; any other number is refused (SMS pumping). */
    allowedCallingCodes: z
      .array(z.string().regex(/^[1-9][0-9]{0,2}$/, 'must be a country calling code such as 61'))
      .min(1),
    templates: smsTemplates,
    pinText,
    trackingPageUrl,
    /** The language of `templates`, `pinText` and `optOutText`: what a recipient gets by default. */
    language: z.string().regex(LANGUAGE_TAG, 'must be a language tag such as en or pt-BR'),
    /**
     * The same texts in more languages, by language tag. A recipient whose booking names one
     * of them gets it (`fa-IR` falls back to `fa`); any other recipient gets the default.
     */
    translations: z
      .record(
        z.string().regex(LANGUAGE_TAG, 'must be a language tag such as fa or pt-BR'),
        smsTranslation,
      )
      .refine((all) => Object.keys(all).length <= MAX_SMS_TRANSLATIONS, {
        message: `at most ${MAX_SMS_TRANSLATIONS} languages`,
      })
      .refine(
        (all) =>
          new Set(Object.keys(all).map((tag) => tag.toLowerCase())).size ===
          Object.keys(all).length,
        { message: 'names a language twice' },
      )
      .optional(),
    /**
     * The "courier arriving" SMS: sent once when the courier carrying a picked-up delivery
     * comes within `radiusMetres` (straight line) of the drop-off. It costs one more SMS per
     * delivery, so it is off unless the Market turns it on.
     */
    arriving: z.strictObject({
      enabled: z.boolean(),
      radiusMetres: z.number().int().min(100).max(5000),
    }),
  }),
  push: z.strictObject({
    offerTitle: textNaming([], 40),
    offerBody: offerPushBody,
  }),
});

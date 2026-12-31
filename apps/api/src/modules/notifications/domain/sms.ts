import { err, ok, type Result } from '@mondapac-drive/shared-kernel';
import type { SmsKind } from './delivery-change';
import type { RetryPolicy } from './outbound-message';

/** The words of the recipient SMS in one language. */
export interface SmsTexts {
  /** Every kind's template; `delayed` may be missing from a translation (handoff 96). */
  readonly templates: Readonly<Record<Exclude<SmsKind, 'delayed'>, string>> & {
    readonly delayed?: string;
  };
  /**
   * Added after the booked message when the delivery has a proof-of-delivery PIN; names
   * `{pin}`. The PIN is read from the delivery at the attempt and is never stored here.
   */
  readonly pinText: string;
  /** Appended to every message, after one space. */
  readonly optOutText: string;
}

/** The "courier arriving" SMS of a Market (`notifications.sms.arriving`). */
export interface ArrivingSmsSettings {
  readonly enabled: boolean;
  /** How near the drop-off (straight line) the courier must be. */
  readonly radiusMetres: number;
}

/**
 * A Market's recipient SMS settings (`notifications.sms` of its Market file). The top-level
 * texts are in the Market's own `language`; `translations` holds the same texts in others.
 */
export interface SmsSettings extends SmsTexts {
  /** The alphanumeric sender id or E.164 number messages come from. */
  readonly senderId: string;
  readonly maxAttempts: number;
  /** The country calling codes recipients may have (SMS pumping control), e.g. `61`. */
  readonly allowedCallingCodes: readonly string[];
  /** The customer tracking page, an https URL naming `{token}` once. */
  readonly trackingPageUrl: string;
  /** The language tag of the top-level texts. */
  readonly language: string;
  readonly translations?: Readonly<Record<string, SmsTexts>>;
  readonly arriving: ArrivingSmsSettings;
}

/**
 * The texts a recipient of `language` gets: the Market's translation for that tag, else for its
 * primary language (`fa-IR` takes `fa`), else the Market's own texts. Tags match in any letter
 * case. No language, or one the Market has no texts for, gets the Market's own.
 */
export function smsTextsFor(settings: SmsSettings, language?: string | null): SmsTexts {
  if (language === undefined || language === null || language === '') return settings;
  const translations = Object.entries(settings.translations ?? {});
  const find = (tag: string) =>
    translations.find(([key]) => key.toLowerCase() === tag.toLowerCase())?.[1];
  const wanted = language.toLowerCase();
  const primary = wanted.split('-')[0] ?? wanted;
  const own = settings.language.toLowerCase();
  if (wanted === own) return settings;
  const exact = find(wanted);
  if (exact !== undefined) return exact;
  if (primary === own || primary === own.split('-')[0]) return settings;
  return find(primary) ?? settings;
}

/** The values a template may name; the tracking link exists only once tracking issued one. */
export interface SmsValues {
  readonly reference: string;
  readonly trackingUrl?: string;
  /** The recipient's proof-of-delivery PIN: shown in the booked message only. */
  readonly pin?: string;
  /** The new expected time, as the recipient's clock shows it (the delayed message). */
  readonly newTime?: string;
}

export type SmsRenderError =
  'sms.tracking-link-missing' | 'sms.pin-invalid' | 'sms.template-missing';

/** A PIN as a message may show it: 4 to 8 digits, nothing else. */
const PIN = /^[0-9]{4,8}$/;

/**
 * The customer's tracking URL for a link token: the Market's page with the token in place of
 * `{token}`. The token is url-safe by construction; it is encoded anyway.
 */
export function trackingUrlFor(settings: SmsSettings, token: string): string {
  return settings.trackingPageUrl.replace('{token}', encodeURIComponent(token));
}

/** The longest reference a message shows; a merchant's reference is cut to this. */
export const MAX_SMS_REFERENCE_LENGTH = 32;

/**
 * The merchant's order reference as a message may show it: letters, digits and `-_#` only, at
 * most {@link MAX_SMS_REFERENCE_LENGTH} characters. A reference is merchant text: without dots,
 * slashes and colons no phone turns it into a link (`pay-now.io/x`), and line breaks and
 * look-alike characters stay out of a message sent in Drive's name.
 */
export function safeReference(reference: string): string {
  return reference.replace(/[^A-Za-z0-9\-_#]/g, '').slice(0, MAX_SMS_REFERENCE_LENGTH);
}

/**
 * The text of one recipient SMS: the template of `kind` with its placeholders filled, then, for a
 * booked message with a PIN, the PIN text, then the opt-out text, all in the given texts (see
 * {@link smsTextsFor}). A template that names `{trackingUrl}` cannot be sent without a link. A
 * PIN is only ever shown in the booked message, and only as 4 to 8 digits.
 */
export function renderSms(
  settings: SmsTexts,
  kind: SmsKind,
  values: SmsValues,
): Result<string, SmsRenderError> {
  const template = settings.templates[kind];
  if (template === undefined) return err('sms.template-missing');
  if (template.includes('{trackingUrl}') && values.trackingUrl === undefined) {
    return err('sms.tracking-link-missing');
  }
  const filled = template
    .replaceAll('{reference}', safeReference(values.reference))
    .replaceAll('{trackingUrl}', values.trackingUrl ?? '')
    .replaceAll('{newTime}', values.newTime ?? '');
  if (kind !== 'booked' || values.pin === undefined) return ok(`${filled} ${settings.optOutText}`);
  if (!PIN.test(values.pin)) return err('sms.pin-invalid');
  const pinText = settings.pinText.replaceAll('{pin}', values.pin);
  return ok(`${filled} ${pinText} ${settings.optOutText}`);
}

/** The retry rules of SMS: the Market's attempts, then 30 s doubling to 30 min. */
export function smsRetryPolicy(settings: SmsSettings): RetryPolicy {
  return { maxAttempts: settings.maxAttempts, firstRetrySeconds: 30, maxRetrySeconds: 1800 };
}

/** A phone number in E.164 form (`+` and 7 to 15 digits). Personal data: never logged or stored here. */
export type PhoneNumber = string & { readonly __brand: 'PhoneNumber' };

/**
 * A recipient number as an SMS provider takes it. Spaces, dots, dashes and brackets are
 * dropped; the number must then be international (`+` and country code), since a national
 * form would need the Market's numbering plan.
 */
export function parsePhoneNumber(raw: string): PhoneNumber | undefined {
  const compact = raw.replace(/[\s().-]/g, '');
  return /^\+[1-9][0-9]{6,14}$/.test(compact) ? (compact as PhoneNumber) : undefined;
}

/**
 * Whether a number is in a country the Market sends SMS to. Numbers elsewhere are refused, so a
 * booking with a premium-rate foreign number cannot make Drive pay for messages (SMS pumping).
 */
export function isAllowedRecipient(settings: SmsSettings, phone: PhoneNumber): boolean {
  return settings.allowedCallingCodes.some((code) => phone.startsWith(`+${code}`));
}

/**
 * The texts for one message: the recipient's language (see {@link smsTextsFor}) when it has a
 * template of `kind`, else the Market's own (a translation saved before the delayed message
 * existed has none).
 */
export function smsTextsForKind(
  settings: SmsSettings,
  kind: SmsKind,
  language?: string | null,
): SmsTexts {
  const texts = smsTextsFor(settings, language);
  return texts.templates[kind] === undefined ? settings : texts;
}

/** A time as a recipient's clock shows it: hour and minute in the Market's zone and language. */
export function localClockTime(
  instant: { readonly epochMilliseconds: number },
  timeZone: string,
  language: string,
): string {
  let locale = language;
  try {
    Intl.DateTimeFormat.supportedLocalesOf([language]);
  } catch {
    locale = 'en';
  }
  return new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' }).format(
    instant.epochMilliseconds,
  );
}

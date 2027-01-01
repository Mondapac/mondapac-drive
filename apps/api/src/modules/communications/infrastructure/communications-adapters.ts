import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { CallContext, MarketContext, MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import type { DeliveryContacts } from '../../delivery/contracts/delivery-contacts.contract';
import type { ResolveTrackingLink } from '../../tracking';
import type {
  CommunicationsSecrets,
  CommunicationsSettings,
  CommunicationsSettingsProvider,
  DeliveryContactReader,
  MaskedVoice,
  PostLimiter,
  RecipientLinks,
  WebhookVerifier,
} from '../application/ports';
import { CODE_DIGITS } from '../domain/call';

export class DeliveryContactsAdapter implements DeliveryContactReader {
  constructor(private readonly contacts: DeliveryContacts) {}

  of(market: MarketContext, deliveryId: string) {
    return this.contacts.of(market, deliveryId);
  }
}

export class TrackingRecipientLinks implements RecipientLinks {
  constructor(private readonly links: ResolveTrackingLink) {}

  async resolve(context: CallContext, token: string): Promise<string | undefined> {
    const result = await this.links.execute(context, { token });
    return result.ok ? result.value.deliveryId : undefined;
  }
}

export interface VoiceCredentials {
  readonly accountSid: string;
  /** A secret: never logged. */
  readonly authToken: string;
}

/** Twilio's account and token (`TWILIO_*`), or null when the provider is not configured. */
export function voiceCredentials(
  env: Readonly<Record<string, string | undefined>>,
): VoiceCredentials | null {
  const accountSid = env.TWILIO_ACCOUNT_SID ?? '';
  const authToken = env.TWILIO_AUTH_TOKEN ?? '';
  if (accountSid === '' && authToken === '') return null;
  if (!/^AC[0-9a-f]{32}$/.test(accountSid) || !/^[0-9a-f]{32}$/.test(authToken)) {
    throw new Error('TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN must both be set and well formed');
  }
  return { accountSid, authToken };
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** SMS from a pool number through Twilio's Messages API (a fixed host: no SSRF surface). */
export class TwilioMaskedVoice implements MaskedVoice {
  readonly available = true;
  readonly #logger = new Logger('Communications');

  constructor(
    private readonly credentials: VoiceCredentials,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async sendSms(from: string, to: string, body: string): Promise<boolean> {
    const { accountSid, authToken } = this.credentials;
    try {
      const response = await this.fetchImpl(
        `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
          headers: {
            Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ From: from, To: to, Body: body }).toString(),
        },
      );
      if (!response.ok) {
        this.#logger.warn({ msg: 'communications.sms-refused', status: response.status });
      }
      return response.ok;
    } catch {
      this.#logger.warn({ msg: 'communications.sms-network' });
      return false;
    }
  }
}

/** While the provider is not configured: calls are relayed and nothing is texted. */
export class UnconfiguredMaskedVoice implements MaskedVoice {
  readonly available = false;

  sendSms(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

/** For tests and local runs: keeps what would have been sent, in memory only. */
export class FakeMaskedVoice implements MaskedVoice {
  available = true;
  fails = false;
  readonly sent: { readonly from: string; readonly to: string; readonly body: string }[] = [];

  sendSms(from: string, to: string, body: string): Promise<boolean> {
    if (this.fails) return Promise.resolve(false);
    this.sent.push({ from, to, body });
    return Promise.resolve(true);
  }
}

/** Twilio's signature: HMAC-SHA1 of the full URL and the sorted form fields, base64. */
export function twilioSignature(
  authToken: string,
  url: string,
  params: Readonly<Record<string, string>>,
): string {
  const data = Object.keys(params)
    .sort()
    .reduce((text, key) => text + key + params[key], url);
  return createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

export class TwilioWebhookVerifier implements WebhookVerifier {
  constructor(
    private readonly authToken: string | null,
    private readonly publicBaseUrl: string | null,
  ) {}

  verify(
    pathAndQuery: string,
    params: Readonly<Record<string, string>>,
    signature: string | undefined,
  ): boolean {
    if (this.authToken === null || this.publicBaseUrl === null || signature === undefined) {
      return false;
    }
    const url = `${this.publicBaseUrl.replace(/\/+$/, '')}${pathAndQuery}`;
    const expected = Buffer.from(twilioSignature(this.authToken, url, params));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}

export class HmacCommunicationsSecrets implements CommunicationsSecrets {
  readonly #key: Buffer;

  constructor(key: Uint8Array) {
    this.#key = Buffer.from(key);
  }

  newCode(): string {
    return String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0');
  }

  codeHash(marketId: MarketId, code: string): string {
    return this.#hash('code', marketId, code);
  }

  phoneHash(marketId: MarketId, number: string): string {
    return this.#hash('phone', marketId, number);
  }

  #hash(purpose: string, marketId: MarketId, value: string): string {
    return createHmac('sha256', this.#key)
      .update(`communications.${purpose}\0${marketId}\0${value}`)
      .digest('hex');
  }
}

export class ConfigCommunicationsSettings implements CommunicationsSettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): CommunicationsSettings {
    const market = this.markets.get(marketId);
    return {
      ...market.communications,
      callingCodes: market.notifications.sms.allowedCallingCodes,
      supportPhone: market.tracking.recipientSupportPhone,
      defaultLocale: market.defaultLocale,
    };
  }
}

export class PlatformPostLimiter implements PostLimiter {
  constructor(private readonly limits: SubjectRateLimits) {}

  count(subject: string) {
    return this.limits.count('communications-message', `communications:${subject}`);
  }
}

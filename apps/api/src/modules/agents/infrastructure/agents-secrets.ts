import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Temporal } from '@mondapac-drive/shared-kernel';
import { type MarketId } from '@mondapac-drive/shared-kernel';
import type { AppConfig } from '../../../platform/config/app-config';
import type { CodeSecrets, SalesWebhookVerifier } from '../application/ports';
import { CODE_LENGTH, formatCode, type ContactKind } from '../domain/codes';

/** A key of the agent hub is missing, malformed or too short where a real one is required. */
export class AgentsKeyRefusedError extends Error {
  override readonly name = 'AgentsKeyRefusedError';
  constructor(variable: string, reason: string) {
    super(`${variable}: ${reason}`);
  }
}

/** The fewest bytes a key may have. */
export const MIN_KEY_BYTES = 32;

type Env = Readonly<Record<string, string | undefined>>;

function decodeKey(variable: string, raw: string): Uint8Array {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw))
    throw new AgentsKeyRefusedError(variable, 'not base64');
  const key = Buffer.from(raw, raw.includes('-') || raw.includes('_') ? 'base64url' : 'base64');
  if (key.length < MIN_KEY_BYTES) {
    throw new AgentsKeyRefusedError(variable, `at least ${MIN_KEY_BYTES} bytes`);
  }
  return new Uint8Array(key);
}

/**
 * The hub's own key (`AGENTS_KEY`, base64 of at least 32 random bytes), from which the keys
 * that hash verification codes and contacts are derived. Anywhere but an explicit `development`
 * or `test` run an unset key stops the process at start-up. Unset in such a run, a local
 * stand-in derived from `DATABASE_URL` is used (as notifications' webhook key does), with a
 * warning. Never logged.
 */
export function agentsKey(
  env: Env,
  environment: Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit' | 'databaseUrl'>,
): Uint8Array {
  const raw = env.AGENTS_KEY;
  if (raw !== undefined && raw !== '') return decodeKey('AGENTS_KEY', raw);
  const { nodeEnv, nodeEnvExplicit } = environment;
  if (nodeEnvExplicit !== true || (nodeEnv !== 'development' && nodeEnv !== 'test')) {
    throw new AgentsKeyRefusedError(
      'AGENTS_KEY',
      'required outside an explicit development or test run',
    );
  }
  new Logger('AgentsKey').warn({
    msg: 'agents.key.local-stand-in',
    nodeEnv,
    note: 'verification codes hash with the local stand-in key, which protects nothing',
  });
  return new Uint8Array(
    createHash('sha256')
      .update('mondapac-drive.agents.key.stand-in.v1\0')
      .update(environment.databaseUrl)
      .digest(),
  );
}

/**
 * The secret the marketplace signs net-sales webhooks with (`AGENTS_SALES_WEBHOOK_SECRET`,
 * base64 of at least 32 bytes), or null: the webhook is then off and only the CSV import feeds
 * sales. Never logged.
 */
export function salesWebhookSecret(env: Env): Uint8Array | null {
  const raw = env.AGENTS_SALES_WEBHOOK_SECRET;
  if (raw === undefined || raw === '') return null;
  return decodeKey('AGENTS_SALES_WEBHOOK_SECRET', raw);
}

const derive = (key: Uint8Array, purpose: string): Buffer =>
  createHmac('sha256', key).update(`mondapac-drive.agents.${purpose}.v1`).digest();

/**
 * {@link CodeSecrets} over `AGENTS_KEY`: two keys derived for codes and contacts, each hash bound
 * to the Market (and a contact to its kind), so a hash of one Market never matches in another.
 */
export class HmacCodeSecrets implements CodeSecrets {
  readonly #codeKey: Buffer;
  readonly #contactKey: Buffer;

  constructor(key: Uint8Array) {
    this.#codeKey = derive(key, 'code');
    this.#contactKey = derive(key, 'contact');
  }

  newCode(): string {
    return formatCode(new Uint8Array(randomBytes(CODE_LENGTH)));
  }

  codeHash(marketId: MarketId, canonicalCode: string): Uint8Array {
    return new Uint8Array(
      createHmac('sha256', this.#codeKey).update(`${marketId}\0${canonicalCode}`).digest(),
    );
  }

  contactHash(marketId: MarketId, kind: ContactKind, canonical: string): Uint8Array {
    return new Uint8Array(
      createHmac('sha256', this.#contactKey).update(`${marketId}\0${kind}\0${canonical}`).digest(),
    );
  }

  contentHash(fingerprint: string): Uint8Array {
    return new Uint8Array(createHash('sha256').update(fingerprint).digest());
  }
}

/** The signature window, either way, in seconds (as Drive's own webhooks). */
export const SIGNATURE_WINDOW_SECONDS = 300;

/**
 * {@link SalesWebhookVerifier} in Drive's webhook format (docs/notifications/webhooks.md):
 * `Drive-Timestamp: <unix seconds>`, `Drive-Signature: v1=<hex>[,v1=<hex>]` with HMAC-SHA256 over
 * `<timestamp>.<raw body>`; any one `v1` may match (a rotation signs twice).
 */
export class HmacSalesWebhookVerifier implements SalesWebhookVerifier {
  constructor(private readonly secret: Uint8Array | null) {}

  verify(
    rawBody: Buffer,
    headers: { readonly timestamp?: string; readonly signature?: string },
    now: Temporal.Instant,
  ): 'ok' | 'invalid' | 'disabled' {
    if (this.secret === null) return 'disabled';
    const { timestamp, signature } = headers;
    if (timestamp === undefined || !/^[0-9]{1,12}$/.test(timestamp)) return 'invalid';
    if (signature === undefined || signature.length > 1000) return 'invalid';
    const skew = Math.abs(Number(timestamp) - Math.floor(now.epochMilliseconds / 1000));
    if (skew > SIGNATURE_WINDOW_SECONDS) return 'invalid';
    const expected = createHmac('sha256', this.secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest();
    const matches = signature
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.startsWith('v1='))
      .map((part) => part.slice(3))
      .filter((hex) => /^[0-9a-f]{64}$/.test(hex))
      .some((hex) => timingSafeEqual(Buffer.from(hex, 'hex'), expected));
    return matches ? 'ok' : 'invalid';
  }
}

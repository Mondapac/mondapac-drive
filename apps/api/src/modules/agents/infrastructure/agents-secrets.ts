import { createHash, createHmac, randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { type MarketId } from '@mondapac-drive/shared-kernel';
import type { AppConfig } from '../../../platform/config/app-config';
import type { CodeSecrets } from '../application/ports';
import { referralCodeFrom } from '../domain/agent';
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

  newReferralCode(): string {
    for (;;) {
      const code = referralCodeFrom(new Uint8Array(randomBytes(16)));
      if (code !== null) return code;
    }
  }
}

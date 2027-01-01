import { createHash, hkdfSync } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { lengthPrefixed } from './envelope';
import { STACK_SECRET_LABELS, type StackSecretLabel, type StackSecrets } from './stack-secrets';

const SECRET_BYTES = 32;

/** The HKDF info of a stack secret: no label's input is another's. */
export const stackSecretInfo = (label: StackSecretLabel): Buffer =>
  lengthPrefixed(['mondapac.stack-secret.v1', label]);

/** Secrets already derived, handed out as copies. */
export class DerivedStackSecrets implements StackSecrets {
  readonly #secrets: ReadonlyMap<StackSecretLabel, Buffer>;

  constructor(secrets: ReadonlyMap<StackSecretLabel, Uint8Array>) {
    for (const label of STACK_SECRET_LABELS) {
      if (secrets.get(label)?.length !== SECRET_BYTES) {
        throw new TypeError(`The stack secret ${label} is ${SECRET_BYTES} bytes`);
      }
    }
    this.#secrets = new Map([...secrets].map(([label, bytes]) => [label, Buffer.from(bytes)]));
  }

  secret(label: StackSecretLabel): Uint8Array {
    const found = this.#secrets.get(label);
    if (found === undefined) throw new TypeError('Unknown stack secret');
    return new Uint8Array(found);
  }
}

/** Every label's secret by HKDF-SHA-256 of a 32-byte root (the sealed root key adapter). */
export function stackSecretsFromRoot(root: Uint8Array): StackSecrets {
  return new DerivedStackSecrets(
    new Map(
      STACK_SECRET_LABELS.map((label) => [
        label,
        new Uint8Array(
          hkdfSync('sha256', root, new Uint8Array(0), stackSecretInfo(label), SECRET_BYTES),
        ),
      ]),
    ),
  );
}

/** The stand-in was asked to start outside an explicit development or test environment. */
export class LocalStackSecretsRefusedError extends Error {
  override readonly name = 'LocalStackSecretsRefusedError';
  constructor() {
    super(
      'The stack secrets are local stand-ins: they start only when NODE_ENV is explicitly ' +
        '"development" or "test". Set KEY_MANAGEMENT (sealed-root-key or aws-kms)',
    );
  }
}

/** The stand-in constants, unchanged from before KEY_MANAGEMENT, so local data keeps working. */
const STAND_IN_INPUT: Readonly<Record<StackSecretLabel, string>> = {
  'identity.throttle': 'mondapac.identity.throttle.stand-in.v1',
  'platform.rate-limit': 'mondapac.platform.rate-limit.secret.stand-in.v1',
  'communications.hmac': 'mondapac.communications.hmac.stand-in.v1',
};

/**
 * The local and CI stand-ins: derived from constants of this file, so they are NOT secrets,
 * which is why they refuse to start unless `NODE_ENV` was explicitly set to `development` or
 * `test` (H4). A warning names the stand-in at start.
 */
export function localStackSecrets(
  environment: Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit'>,
): StackSecrets {
  const { nodeEnv, nodeEnvExplicit } = environment;
  if (nodeEnvExplicit !== true || (nodeEnv !== 'development' && nodeEnv !== 'test')) {
    throw new LocalStackSecretsRefusedError();
  }
  new Logger('StackSecrets').warn({
    msg: 'platform.stack-secrets.local-stand-in',
    nodeEnv,
    note: 'throttle and rate-limit keys use the local stand-in secrets, which protect nothing',
  });
  return new DerivedStackSecrets(
    new Map(
      STACK_SECRET_LABELS.map((label) => [
        label,
        new Uint8Array(createHash('sha256').update(STAND_IN_INPUT[label]).digest()),
      ]),
    ),
  );
}

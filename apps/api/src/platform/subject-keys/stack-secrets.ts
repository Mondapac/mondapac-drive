/**
 * The stack secrets: 32-byte keys a Region Stack keeps for keyed hashes that must agree across
 * every api and worker process, such as the identity throttle keys and the rate-limit counter
 * keys. They are derived at start from the key management in use (key-management.ts), never
 * stored or logged. This file is the port a module may import; the derivations are in
 * stack-secret-derivation.ts. Rotating the root changes them: counters reset, pending invitation
 * acceptances expire, unused call codes stop working and an open masking session no longer
 * matches its recipient's SMS or callback until the delivery's next change re-hashes it.
 */
export const STACK_SECRET_LABELS = [
  'identity.throttle',
  'platform.rate-limit',
  'communications.hmac',
] as const;
export type StackSecretLabel = (typeof STACK_SECRET_LABELS)[number];

export interface StackSecrets {
  /** The 32-byte secret of the label. */
  secret(label: StackSecretLabel): Uint8Array;
}

/** Nest token of {@link StackSecrets}, exported by the subject-keys module. */
export const STACK_SECRETS = Symbol('STACK_SECRETS');

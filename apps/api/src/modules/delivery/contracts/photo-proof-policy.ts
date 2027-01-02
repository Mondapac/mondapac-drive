import type { CallContext } from '@mondapac-drive/shared-kernel';

/**
 * Whether a courier must prove deliveries with a photo instead of the recipient's PIN (a
 * reviewer's decision in integrity, handoff 99). Asked with the courier's own context.
 */
export interface PhotoProofPolicy {
  required(context: CallContext): Promise<boolean>;
}

/**
 * Where integrity plugs its policy into delivery (delivery owns the port; integrity, which
 * imports delivery, sets it at start). Without one, a PIN is always accepted. A policy that
 * fails answers "required": a broken read must not lift a reviewer's decision (Hassan M1), and
 * the courier can still prove the delivery with a photo.
 */
export class PhotoProofPolicies implements PhotoProofPolicy {
  #policy: PhotoProofPolicy | undefined;

  use(policy: PhotoProofPolicy): void {
    this.#policy = policy;
  }

  async required(context: CallContext): Promise<boolean> {
    if (this.#policy === undefined) return false;
    try {
      return await this.#policy.required(context);
    } catch {
      return true;
    }
  }
}

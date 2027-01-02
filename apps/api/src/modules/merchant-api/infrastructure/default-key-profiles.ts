import type { CallContext, Clock } from '@mondapac-drive/shared-kernel';
import type { ApiKeyProfiles } from '../../../platform/api-key-policy';
import type { KeyProfileRepository } from '../application/ports';
import { defaultProfile } from '../domain/key-profile';

/** {@link ApiKeyProfiles} on the key profiles: the profile of a key its own store issued. */
export class DefaultKeyProfiles implements ApiKeyProfiles {
  constructor(
    private readonly profiles: KeyProfileRepository,
    private readonly clock: Clock,
  ) {}

  async createDefault(
    context: CallContext,
    key: { readonly keyId: string; readonly merchantId: string },
  ): Promise<void> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated') throw new Error('createDefault: no issuing account');
    const saved = await this.profiles.save(market, {
      ...defaultProfile(key.keyId, key.merchantId),
      updatedBy: actor.accountId,
      updatedAt: this.clock.now(),
    });
    if (!saved) throw new Error('createDefault: the key has another profile');
  }
}

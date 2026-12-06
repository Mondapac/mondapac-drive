import { parseId, type CallContext } from '@mondapac-drive/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { CourierNames } from '../application/ports';

/**
 * {@link CourierNames} over identity's `courierFirstNameOf` (system context). A refusal or a
 * miss answers undefined: the tracking page then shows no name.
 */
export class IdentityCourierNames implements CourierNames {
  constructor(private readonly identity: IdentityFacade) {}

  async firstNameOf(context: CallContext, courierId: string): Promise<string | undefined> {
    const id = parseId<'Account'>(courierId);
    if (!id.ok) return undefined;
    try {
      const found = await this.identity.courierFirstNameOf(context, id.value);
      return found.ok && found.value !== null ? found.value : undefined;
    } catch {
      // A failed read must not hold up the lifecycle: the page shows no name.
      return undefined;
    }
  }
}

import { createHmac, hkdfSync } from 'node:crypto';
import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { StackSecrets } from '../../../platform/subject-keys/stack-secrets';
import type { IntegrityKeys } from '../application/ports';
import type { LatLng } from '../domain/signals';

/** The HKDF info of integrity's key: distinct from every other use of the stack secret. */
const KEY_INFO = 'mondapac-drive.integrity.keys.v1';

/**
 * {@link IntegrityKeys}: HMAC-SHA256 under a key derived with HKDF from the stack's rate-limit
 * secret (the same derivation the subject rate limits use, with integrity's own info), so every
 * api and worker process agrees and nothing is stored but the hash. Rotating the root changes
 * every key, which only restarts the device and address counts.
 */
export class HmacIntegrityKeys implements IntegrityKeys {
  readonly #key: Buffer;

  constructor(secrets: StackSecrets) {
    this.#key = Buffer.from(
      hkdfSync('sha256', secrets.secret('platform.rate-limit'), new Uint8Array(0), KEY_INFO, 32),
    );
  }

  private hash(market: MarketId, kind: string, value: string): string {
    return createHmac('sha256', this.#key)
      .update(`${market}\u0000${kind}\u0000${value}`)
      .digest('hex');
  }

  device(market: MarketId, installId: string): string {
    return `d:${this.hash(market, 'device', installId.toLowerCase())}`;
  }

  address(market: MarketId, postcode: string, point: LatLng): string {
    // About 11 m of latitude: the same door booked twice rounds to the same key.
    const place = `${postcode.trim().toUpperCase()}|${point.lat.toFixed(4)}|${point.lng.toFixed(4)}`;
    return `a:${this.hash(market, 'address', place)}`;
  }
}

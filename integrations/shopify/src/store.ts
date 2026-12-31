import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface OrderRecord {
  orderId: string;
  fulfillmentIds: string[];
  deliveryId?: string;
  trackingUrl?: string;
  lastEventAt?: string;
}

const EVENT_TTL_SECONDS = 7 * 24 * 3600;

/**
 * Which Drive delivery belongs to which order, and the webhook events already applied. A JSON
 * file (no personal data) for one app instance; without a path, memory only.
 */
export class Store {
  readonly #path: string | undefined;
  #data: { orders: Record<string, OrderRecord>; events: Record<string, number> } = {
    orders: {},
    events: {},
  };

  constructor(path?: string) {
    this.#path = path;
    if (path === undefined) return;
    try {
      this.#data = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      // A damaged file must stop the start, not be overwritten.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  order(reference: string): OrderRecord | undefined {
    return Object.hasOwn(this.#data.orders, reference) ? this.#data.orders[reference] : undefined;
  }

  saveOrder(reference: string, record: OrderRecord): void {
    this.#data.orders[reference] = record;
    this.#write();
  }

  seen(eventId: string): boolean {
    return Object.hasOwn(this.#data.events, eventId);
  }

  markSeen(eventId: string, nowSeconds: number): void {
    for (const [id, at] of Object.entries(this.#data.events)) {
      if (nowSeconds - at > EVENT_TTL_SECONDS) delete this.#data.events[id];
    }
    this.#data.events[eventId] = nowSeconds;
    this.#write();
  }

  #write(): void {
    if (this.#path === undefined) return;
    mkdirSync(dirname(this.#path), { recursive: true });
    writeFileSync(`${this.#path}.tmp`, JSON.stringify(this.#data), { mode: 0o600 });
    renameSync(`${this.#path}.tmp`, this.#path);
  }
}

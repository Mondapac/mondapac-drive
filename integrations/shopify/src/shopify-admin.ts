import type { Fetch } from './drive-client.ts';

export type FulfillmentEventStatus =
  | 'confirmed'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'failure';

export interface ShopifyAdmin {
  updateTracking(
    fulfillmentId: string,
    tracking: { company: string; number: string; url: string },
  ): Promise<void>;
  addEvent(orderId: string, fulfillmentId: string, status: FulfillmentEventStatus): Promise<void>;
}

/** The two REST Admin API calls the app makes. */
export class ShopifyAdminClient implements ShopifyAdmin {
  readonly #options: { shopDomain: string; accessToken: string; apiVersion: string; fetch?: Fetch };

  constructor(options: {
    shopDomain: string;
    accessToken: string;
    apiVersion: string;
    fetch?: Fetch;
  }) {
    this.#options = options;
  }

  async updateTracking(
    fulfillmentId: string,
    tracking: { company: string; number: string; url: string },
  ) {
    await this.#post(`fulfillments/${encodeURIComponent(fulfillmentId)}/update_tracking.json`, {
      fulfillment: { notify_customer: false, tracking_info: tracking },
    });
  }

  async addEvent(orderId: string, fulfillmentId: string, status: FulfillmentEventStatus) {
    await this.#post(
      `orders/${encodeURIComponent(orderId)}/fulfillments/${encodeURIComponent(fulfillmentId)}/events.json`,
      { event: { status } },
    );
  }

  async #post(path: string, body: unknown): Promise<void> {
    const { shopDomain, accessToken, apiVersion } = this.#options;
    const send = this.#options.fetch ?? fetch;
    const response = await send(`https://${shopDomain}/admin/api/${apiVersion}/${path}`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Shopify answered ${response.status}`);
  }
}

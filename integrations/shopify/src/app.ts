import type { Config } from './config.ts';
import { DriveError, type DriveApi } from './drive-client.ts';
import { deliveryBody, quoteBody, type ShopifyItem, type ShopifyOrder } from './mapping.ts';
import { toShopifySubunits } from './money.ts';
import type { FulfillmentEventStatus, ShopifyAdmin } from './shopify-admin.ts';
import { sameText, verifyDrive, verifyShopify } from './signatures.ts';
import type { OrderRecord, Store } from './store.ts';

export interface Request {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly rawBody: Buffer;
  readonly correlationId: string;
}

export interface Response {
  readonly status: number;
  readonly body: unknown;
}

export interface Deps {
  readonly config: Config;
  readonly drive: DriveApi;
  readonly shopify: ShopifyAdmin;
  readonly store: Store;
  readonly nowSeconds: () => number;
  /** Ids and codes only: never a name, phone, address or secret. */
  readonly log: (event: string, fields: Record<string, unknown>) => void;
}

interface DriveEvent {
  readonly id: string;
  readonly type: string;
  readonly occurredAt: string;
  readonly data: {
    readonly deliveryId: string;
    readonly externalReference: string;
    readonly status: string;
  };
}

const COMPANY = 'Mondapac Drive';
export const SERVICE_CODE = 'mondapac-drive';

const EVENT_STATUS: Readonly<Record<string, FulfillmentEventStatus>> = {
  ASSIGNED: 'confirmed',
  PICKED_UP: 'in_transit',
  AT_DROPOFF: 'out_for_delivery',
  DELIVERED: 'delivered',
  DELIVERY_FAILED: 'failure',
  RETURNING: 'failure',
  RETURNED: 'failure',
};

const answer = (status: number, body: unknown = {}): Response => ({ status, body });
const header = (request: Request, name: string): string => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : '';
};
const json = <T>(raw: Buffer): T | undefined => {
  try {
    const value: unknown = JSON.parse(raw.toString('utf8'));
    return typeof value === 'object' && value !== null ? (value as T) : undefined;
  } catch {
    return undefined;
  }
};
const codeOf = (error: unknown): string =>
  error instanceof DriveError ? `${error.status}:${error.code}` : 'internal';

export function createApp(deps: Deps) {
  const { config, drive, shopify, store, log } = deps;
  const inFlight = new Set<string>();

  /** Shopify's carrier service callback. Every failure means: no Drive rate. */
  async function rates(request: Request): Promise<Response> {
    const none = answer(200, { rates: [] });
    const rate = json<{
      rate?: {
        destination?: { postal_code?: string | null };
        items?: ShopifyItem[];
      };
    }>(request.rawBody)?.rate;
    if (!rate) return none;
    try {
      const body = quoteBody(
        config,
        rate.destination?.postal_code ?? '',
        rate.items ?? [],
        deps.nowSeconds(),
      );
      if (!body) return none;
      const quote = await drive.quote(body);
      if (quote.total.currency !== config.driveCurrency) {
        log('rates.currency-mismatch', { correlationId: request.correlationId });
        return none;
      }
      return answer(200, {
        rates: [
          {
            service_name: config.serviceName,
            service_code: `${SERVICE_CODE}:${config.mode}`,
            total_price: toShopifySubunits(quote.total),
            currency: quote.total.currency,
            description: 'Local courier delivery',
          },
        ],
      });
    } catch (error) {
      log('rates.unavailable', { correlationId: request.correlationId, code: codeOf(error) });
      return none;
    }
  }

  /** Writes the tracking link to each fulfilment; fetches the link first when not yet known. */
  async function showTracking(record: OrderRecord, reference: string): Promise<void> {
    if (!record.deliveryId) return;
    if (!record.trackingUrl) {
      record.trackingUrl = await drive.trackingUrl(record.deliveryId);
      store.saveOrder(reference, record);
    }
    for (const id of record.fulfillmentIds) {
      await shopify.updateTracking(id, {
        company: COMPANY,
        number: record.deliveryId,
        url: record.trackingUrl,
      });
    }
  }

  async function orderFulfilled(order: ShopifyOrder, correlationId: string): Promise<Response> {
    const chosen = order.shipping_lines?.some((line) => line.code?.startsWith(SERVICE_CODE));
    if (!config.bookAll && !chosen) return answer(200, { ignored: 'other-carrier' });
    const fulfillmentIds = (order.fulfillments ?? [])
      .filter((f) => f.status === undefined || f.status === 'success')
      .map((f) => String(f.id));
    if (fulfillmentIds.length === 0) return answer(200, { ignored: 'no-fulfillment' });

    const reference = `${config.referencePrefix}${order.id}`;
    const known = store.order(reference);
    const record: OrderRecord = {
      ...known,
      orderId: String(order.id),
      fulfillmentIds: [...new Set([...(known?.fulfillmentIds ?? []), ...fulfillmentIds])],
    };
    // Saved before the call, so a Drive webhook that overtakes the answer finds the order.
    store.saveOrder(reference, record);

    if (!record.deliveryId) {
      const body = deliveryBody(config, reference, order, deps.nowSeconds());
      if (!body) {
        log('booking.missing-details', { correlationId, reference });
        return answer(200, { ignored: 'missing-details' });
      }
      try {
        const delivery = await drive.createDelivery(
          body,
          `shopify:${config.shopDomain}:${order.id}:${fulfillmentIds[0]}`,
        );
        record.deliveryId = delivery.id;
        store.saveOrder(reference, record);
        log('booking.booked', { correlationId, reference, deliveryId: delivery.id });
      } catch (error) {
        log('booking.failed', { correlationId, reference, code: codeOf(error) });
        // A non-2xx answer makes Shopify deliver the webhook again.
        const retry = !(error instanceof DriveError) || error.retryable;
        return answer(retry ? 503 : 200, { failed: codeOf(error) });
      }
    }
    try {
      await showTracking(record, reference);
    } catch (error) {
      // The next Drive webhook tries again.
      log('tracking.deferred', { correlationId, reference, code: codeOf(error) });
    }
    return answer(200, { deliveryId: record.deliveryId });
  }

  async function orderCancelled(orderId: number, correlationId: string): Promise<Response> {
    const reference = `${config.referencePrefix}${orderId}`;
    const deliveryId = store.order(reference)?.deliveryId;
    if (!deliveryId) return answer(200, { ignored: 'not-booked' });
    try {
      await drive.cancelDelivery(deliveryId, 'Store order cancelled');
      return answer(200, { cancelled: deliveryId });
    } catch (error) {
      log('cancel.failed', { correlationId, reference, code: codeOf(error) });
      const retry = !(error instanceof DriveError) || error.retryable;
      return answer(retry ? 503 : 200, { failed: codeOf(error) });
    }
  }

  async function shopifyWebhook(request: Request): Promise<Response> {
    const signed = verifyShopify(
      config.shopifyApiSecret,
      header(request, 'x-shopify-hmac-sha256'),
      request.rawBody,
    );
    if (!signed) return answer(401);
    if (header(request, 'x-shopify-shop-domain').toLowerCase() !== config.shopDomain) {
      return answer(403);
    }
    const order = json<ShopifyOrder>(request.rawBody);
    if (!order || !Number.isSafeInteger(order.id)) return answer(400);
    const topic = header(request, 'x-shopify-topic');
    if (topic === 'orders/fulfilled') return orderFulfilled(order, request.correlationId);
    if (topic === 'orders/cancelled') return orderCancelled(order.id, request.correlationId);
    return answer(200, { ignored: 'topic' });
  }

  async function driveWebhook(request: Request): Promise<Response> {
    const signed = verifyDrive({
      secret: config.driveWebhookSecret,
      timestampHeader: header(request, 'drive-timestamp'),
      signatureHeader: header(request, 'drive-signature'),
      rawBody: request.rawBody,
      nowSeconds: deps.nowSeconds(),
    });
    if (!signed) return answer(401);
    const event = json<DriveEvent>(request.rawBody);
    // The signed id and the deduplication header must agree.
    if (!event?.data || !event.id || event.id !== header(request, 'drive-event-id')) {
      return answer(400);
    }
    if (store.seen(event.id)) return answer(200, { duplicate: true });
    if (inFlight.has(event.id)) return answer(409);

    const { externalReference: reference, deliveryId, status } = event.data;
    const record = store.order(reference);
    // Another channel of the same merchant, or a delivery this order no longer has.
    if (!record || (record.deliveryId && record.deliveryId !== deliveryId)) {
      return answer(200, { ignored: 'unknown-delivery' });
    }
    if (record.lastEventAt && Date.parse(event.occurredAt) < Date.parse(record.lastEventAt)) {
      return answer(200, { ignored: 'out-of-date' });
    }
    inFlight.add(event.id);
    try {
      record.deliveryId = deliveryId;
      if (event.type !== 'delivery.cancelled') {
        await showTracking(record, reference);
        const shopifyStatus = EVENT_STATUS[status];
        if (shopifyStatus) {
          for (const id of record.fulfillmentIds) {
            await shopify.addEvent(record.orderId, id, shopifyStatus);
          }
        }
      }
      record.lastEventAt = event.occurredAt;
      store.saveOrder(reference, record);
      store.markSeen(event.id, deps.nowSeconds());
      return answer(200);
    } catch (error) {
      log('drive-webhook.failed', {
        correlationId: request.correlationId,
        eventId: event.id,
        code: codeOf(error),
      });
      return answer(502);
    } finally {
      inFlight.delete(event.id);
    }
  }

  return async function handle(request: Request): Promise<Response> {
    if (request.method === 'GET' && request.path === '/health') return answer(200, { ok: true });
    if (request.method !== 'POST') return answer(404);
    if (request.path.startsWith('/carrier-service/')) {
      // Shopify does not sign every rate request, so the URL carries a secret.
      const token = request.path.slice('/carrier-service/'.length);
      return sameText(token, config.carrierPathToken) ? rates(request) : answer(404);
    }
    if (request.path === '/webhooks/shopify') return shopifyWebhook(request);
    if (request.path === '/webhooks/drive') return driveWebhook(request);
    return answer(404);
  };
}

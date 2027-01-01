// Shopify JSON to Drive request bodies. Quotes carry no personal data.
import type { Config } from './config.ts';

export interface ShopifyItem {
  readonly grams?: number;
  readonly quantity?: number;
}

export interface ShopifyShippingAddress {
  readonly name?: string | null;
  readonly first_name?: string | null;
  readonly last_name?: string | null;
  readonly address1?: string | null;
  readonly address2?: string | null;
  readonly city?: string | null;
  readonly province_code?: string | null;
  readonly zip?: string | null;
  readonly phone?: string | null;
}

export interface ShopifyOrder {
  readonly id: number;
  readonly phone?: string | null;
  readonly customer_locale?: string | null;
  readonly shipping_address?: ShopifyShippingAddress | null;
  readonly shipping_lines?: readonly { readonly code?: string | null }[];
  readonly line_items?: readonly ShopifyItem[];
  readonly fulfillments?: readonly { readonly id: number; readonly status?: string }[];
}

const POSTCODE = /^[0-9A-Za-z -]{3,10}$/;

/** Plain text within Drive's limits: no control or invisible formatting characters. */
export function plain(value: string, max: number): string {
  return [...value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim()]
    .slice(0, max)
    .join('')
    .trim();
}

export function phone(value: string): string | undefined {
  const cleaned = value.replace(/[().\-]/g, '').trim();
  return /^\+?[0-9 ]{6,20}$/.test(cleaned) ? cleaned : undefined;
}

export function parcel(config: Config, items: readonly ShopifyItem[]) {
  let grams = 0;
  for (const item of items) grams += Math.round(item.grams ?? 0) * (item.quantity ?? 1);
  return {
    weightGrams: Number.isSafeInteger(grams) && grams > 0 ? grams : config.parcelWeightGrams,
    volumeLitres: config.parcelVolumeLitres,
    temperature: config.temperature,
  };
}

function service(config: Config, nowSeconds: number) {
  const vehicle = config.vehicle ? { vehicle: config.vehicle } : {};
  if (config.mode === 'on_demand') return { mode: config.mode, ...vehicle };
  // Whole quarter hours, so that quotes of one checkout ask for the same window.
  const start = Math.ceil((nowSeconds + config.scheduledLeadMinutes * 60) / 900) * 900;
  const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
  return {
    mode: config.mode,
    window: { start: iso(start), end: iso(start + config.scheduledWindowMinutes * 60) },
    ...vehicle,
  };
}

/** The postcode stands in for the drop-off address, as the Drive carrier API expects. */
export function quoteBody(
  config: Config,
  postcode: string,
  items: readonly ShopifyItem[],
  nowSeconds: number,
) {
  const clean = postcode.trim();
  if (!POSTCODE.test(clean)) return undefined;
  return {
    pickup: { postcode: config.pickup.postcode, address: config.pickup.address },
    dropoff: { postcode: clean, address: clean },
    parcel: parcel(config, items),
    ...service(config, nowSeconds),
  };
}

/** A booking, or undefined when the order lacks what a courier needs. */
export function deliveryBody(
  config: Config,
  reference: string,
  order: ShopifyOrder,
  nowSeconds: number,
) {
  const to = order.shipping_address;
  if (!to) return undefined;
  const contactName = plain(to.name || `${to.first_name ?? ''} ${to.last_name ?? ''}`, 120);
  const contactPhone = phone(to.phone || order.phone || '');
  const postcode = (to.zip ?? '').trim();
  const address = plain(
    [to.address1, to.address2, to.city, to.province_code].filter(Boolean).join(', '),
    300,
  );
  if (!contactName || !contactPhone || !POSTCODE.test(postcode) || address.length < 3) {
    return undefined;
  }
  const language = /^[a-z]{2,3}(-[A-Z]{2})?$/.exec(order.customer_locale ?? '')?.[0];
  return {
    externalReference: reference,
    pickup: config.pickup,
    dropoff: {
      address,
      postcode,
      contactName,
      contactPhone,
      ...(language ? { language } : {}),
    },
    parcel: parcel(config, order.line_items ?? []),
    ...service(config, nowSeconds),
  };
}

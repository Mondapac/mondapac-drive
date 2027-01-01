import { createHmac, timingSafeEqual } from 'node:crypto';

const TOLERANCE_SECONDS = 300;

/** Constant-time equality of two texts; the length of a digest is not secret. */
export function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** `X-Shopify-Hmac-Sha256`: base64 HMAC-SHA256 of the raw body under the app secret. */
export function verifyShopify(secret: string, header: string, rawBody: Buffer): boolean {
  return sameText(createHmac('sha256', secret).update(rawBody).digest('base64'), header);
}

/** A Drive webhook, as docs/notifications/webhooks.md of the Drive repository defines it. */
export function verifyDrive(input: {
  readonly secret: string;
  readonly timestampHeader: string;
  readonly signatureHeader: string;
  readonly rawBody: Buffer;
  readonly nowSeconds: number;
}): boolean {
  if (!/^[1-9][0-9]{0,11}$/.test(input.timestampHeader)) return false;
  if (Math.abs(input.nowSeconds - Number(input.timestampHeader)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', input.secret)
    .update(`${input.timestampHeader}.`)
    .update(input.rawBody)
    .digest('hex');
  return input.signatureHeader
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1='))
    .some((part) => sameText(part.slice(3), expected));
}

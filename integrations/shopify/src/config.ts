export interface Address {
  readonly address: string;
  readonly postcode: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly notes?: string;
}

export interface Config {
  readonly port: number;
  readonly stateFile: string;
  readonly shopDomain: string;
  readonly shopifyApiSecret: string;
  readonly shopifyAccessToken: string;
  readonly shopifyApiVersion: string;
  readonly carrierPathToken: string;
  readonly driveBaseUrl: string;
  readonly driveApiKey: string;
  readonly driveMarketId: string;
  readonly driveCurrency: string;
  readonly driveWebhookSecret: string;
  readonly pickup: Address;
  readonly parcelWeightGrams: number;
  readonly parcelVolumeLitres: number;
  readonly temperature: 'ambient' | 'chilled' | 'frozen';
  readonly mode: 'on_demand' | 'scheduled';
  readonly scheduledLeadMinutes: number;
  readonly scheduledWindowMinutes: number;
  readonly vehicle: 'bicycle' | 'motorbike' | 'car' | 'van' | undefined;
  readonly referencePrefix: string;
  readonly serviceName: string;
  readonly bookAll: boolean;
  readonly timeoutMs: number;
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing environment variable ${name}`);
    return value;
  };
  const positive = (name: string, fallback: number): number => {
    const value = Number(env[name] || fallback);
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
    return value;
  };
  const oneOf = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
    const value = (env[name] || fallback) as T;
    if (!allowed.includes(value)) throw new Error(`${name} must be one of ${allowed.join(', ')}`);
    return value;
  };
  const driveBaseUrl = required('DRIVE_BASE_URL').replace(/\/+$/, '');
  const url = new URL(driveBaseUrl);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('DRIVE_BASE_URL must use https');
  }
  const carrierPathToken = required('CARRIER_PATH_TOKEN');
  if (carrierPathToken.length < 16) throw new Error('CARRIER_PATH_TOKEN needs 16 characters or more');
  return {
    port: positive('PORT', 3000),
    stateFile: env['STATE_FILE'] || 'data/state.json',
    shopDomain: required('SHOPIFY_SHOP_DOMAIN').toLowerCase(),
    shopifyApiSecret: required('SHOPIFY_API_SECRET'),
    shopifyAccessToken: required('SHOPIFY_ACCESS_TOKEN'),
    shopifyApiVersion: env['SHOPIFY_API_VERSION'] || '2026-10',
    carrierPathToken,
    driveBaseUrl,
    driveApiKey: required('DRIVE_API_KEY'),
    driveMarketId: required('DRIVE_MARKET_ID'),
    driveCurrency: required('DRIVE_CURRENCY').toUpperCase(),
    driveWebhookSecret: required('DRIVE_WEBHOOK_SECRET'),
    pickup: {
      address: required('PICKUP_ADDRESS'),
      postcode: required('PICKUP_POSTCODE'),
      contactName: required('PICKUP_CONTACT_NAME'),
      contactPhone: required('PICKUP_CONTACT_PHONE'),
      ...(env['PICKUP_NOTES'] ? { notes: env['PICKUP_NOTES'] } : {}),
    },
    parcelWeightGrams: positive('PARCEL_WEIGHT_GRAMS', 2000),
    parcelVolumeLitres: positive('PARCEL_VOLUME_LITRES', 10),
    temperature: oneOf('PARCEL_TEMPERATURE', ['ambient', 'chilled', 'frozen'], 'ambient'),
    mode: oneOf('DRIVE_MODE', ['on_demand', 'scheduled'], 'on_demand'),
    scheduledLeadMinutes: positive('SCHEDULED_LEAD_MINUTES', 120),
    scheduledWindowMinutes: positive('SCHEDULED_WINDOW_MINUTES', 120),
    vehicle: env['DRIVE_VEHICLE']
      ? oneOf<NonNullable<Config['vehicle']>>('DRIVE_VEHICLE', ['bicycle', 'motorbike', 'car', 'van'], 'car')
      : undefined,
    referencePrefix: env['REFERENCE_PREFIX'] ?? 'shopify-',
    serviceName: env['SERVICE_NAME'] || 'Mondapac Drive',
    bookAll: env['BOOK_ALL_ORDERS'] === 'true',
    timeoutMs: positive('DRIVE_TIMEOUT_MS', 4000),
  };
}

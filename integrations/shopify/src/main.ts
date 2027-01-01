import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { DriveClient } from './drive-client.ts';
import { createHttpServer } from './server.ts';
import { ShopifyAdminClient } from './shopify-admin.ts';
import { Store } from './store.ts';

const config = loadConfig(process.env);
const log = (event: string, fields: Record<string, unknown>) =>
  console.log(JSON.stringify({ event, ...fields }));

const handle = createApp({
  config,
  drive: new DriveClient({
    baseUrl: config.driveBaseUrl,
    apiKey: config.driveApiKey,
    marketId: config.driveMarketId,
    timeoutMs: config.timeoutMs,
  }),
  shopify: new ShopifyAdminClient({
    shopDomain: config.shopDomain,
    accessToken: config.shopifyAccessToken,
    apiVersion: config.shopifyApiVersion,
  }),
  store: new Store(config.stateFile),
  nowSeconds: () => Math.floor(Date.now() / 1000),
  log,
});

createHttpServer(handle, log).listen(config.port, () => log('listening', { port: config.port }));

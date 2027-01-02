import type { NestApplicationOptions } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { json, urlencoded, type NextFunction, type Request, type Response } from 'express';
import type { HttpLogger } from 'pino-http';
import { buildOpenApiDocument } from './openapi';
import { CLOCK } from './platform/clock/clock.module';
import type { AppConfig } from './platform/config/app-config';
import { APP_CONFIG } from './platform/config/config.module';
import { answerBodyError } from './platform/http/body-errors';
import { clientAddressResolver } from './platform/http/client-address';
import { securityHeaders } from './platform/http/security-headers';
import { HTTP_LOGGER } from './platform/logging/logging.module';
import { httpMetrics } from './platform/metrics/http-metrics';
import { MetricsRegistry } from './platform/metrics/metrics-registry';

/**
 * Options for creating the application, shared by the real server (main.ts) and the HTTP
 * tests. Nest's own body parser is off: `configureApp` mounts the parser after the request
 * logger (slice 0 item 5).
 */
export const APP_OPTIONS = {
  bufferLogs: true,
  bodyParser: false,
  // The parser also keeps the exact bytes as `rawBody`: a payment provider signs its webhooks
  // over them (payouts' provider webhook), and re-serialised JSON would not match.
  rawBody: true,
} as const satisfies NestApplicationOptions;

/** The payouts provider webhook's path, `payouts/:market/provider-webhook`, with its Market. */
const PROVIDER_WEBHOOK_PATH = /^\/payouts\/([A-Z][A-Z0-9_]{1,7})\/provider-webhook\/?$/;

/** The merchant portal's CSV import (its Market is in the `x-market-id` header). */
const MERCHANT_IMPORT_PATH = /^\/merchant-portal\/imports\/?$/;

/** The voice provider's webhook paths, `communications/:market/twilio/*`, with their Market. */
const TWILIO_WEBHOOK_PATH =
  /^\/communications\/([A-Z][A-Z0-9_]{1,7})\/twilio\/(?:voice|voice\/code|voice\/status|sms)\/?$/;

/** What Nest's own parser does with `rawBody: true`: keeps the bytes received. */
function keepRawBody(request: Request & { rawBody?: Buffer }, _response: unknown, buffer: Buffer) {
  if (Buffer.isBuffer(buffer)) request.rawBody = buffer;
}

/**
 * HTTP-level setup shared by the real server (main.ts) and the HTTP tests, so what is
 * tested is what runs. The application must be created with {@link APP_OPTIONS}.
 *
 * Order: the request logger, the security headers, the client address (ADR-0037), the body
 * parser, then Nest's routes and guards. A request the parser rejects (malformed JSON, too
 * large) is therefore logged with its correlation id, and its answer carries the
 * `x-correlation-id` header (Security L4) and the security headers (item 6). A request whose
 * client address is refused is logged and carries the headers too, and its body is never parsed.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<AppConfig>(APP_CONFIG);
  app.disable('x-powered-by');
  // Express trusts no proxy: `req.ip` is the socket's address, and nothing reads it. Behind a BFF
  // the client address is proven by the BFF (ADR-0037), behind the public edge it is the edge's
  // header (EDGE_CIDRS, edge-address.ts); never `true` (slice 0 item 6).
  app.set('trust proxy', false);
  app.enableShutdownHooks();

  // Handoff 58: first, so a request refused anywhere below is counted too.
  app.use(httpMetrics(app.get(MetricsRegistry)));
  app.use(app.get<HttpLogger>(HTTP_LOGGER));
  app.use(securityHeaders({ docsEnabled: config.apiDocsEnabled }));
  app.use(
    clientAddressResolver({
      trust: config.clientAddressTrust,
      edge: config.edgeTrust,
      clock: app.get<Clock>(CLOCK),
    }),
  );
  // The payment provider's webhook sends whole provider objects, which may pass 64 KiB (payouts
  // security review L4): a larger limit on that route only, keeping the exact bytes as `rawBody`
  // for its signature. The parser below then finds the body read and skips it. Only a POST to the
  // exact path of a hosted Market gets it (Hassan L-a): any other request keeps the 64 KiB limit.
  const webhookParser = json({ limit: '512kb', strict: true, inflate: false, verify: keepRawBody });
  const hosted = new Set<string>(config.hostedMarkets);
  app.use(function providerWebhookParser(request: Request, response: Response, next: NextFunction) {
    const market =
      request.method === 'POST' ? PROVIDER_WEBHOOK_PATH.exec(request.path)?.[1] : undefined;
    if (market === undefined || !hosted.has(market)) {
      next();
      return;
    }
    webhookParser(request, response, next);
  });
  // The merchant portal's CSV import (package 106) carries a file of at most 512 KiB as a JSON
  // string, larger once escaped: a larger limit on a POST to that exact path only, and only with a
  // portal session cookie (checked by the guards afterwards); others keep the default limit.
  const importParser = json({ limit: '1100kb', strict: true, inflate: false });
  app.use(function merchantImportParser(request: Request, response: Response, next: NextFunction) {
    if (
      request.method !== 'POST' ||
      !MERCHANT_IMPORT_PATH.test(request.path) ||
      !request.headers.cookie?.includes('__Host-session-merchant-user-')
    ) {
      next();
      return;
    }
    importParser(request, response, next);
  });
  // The voice provider posts form fields: parsed on its webhook paths of a hosted Market only.
  const formParser = urlencoded({ extended: false, limit: '64kb', inflate: false });
  app.use(function voiceWebhookParser(request: Request, response: Response, next: NextFunction) {
    const market =
      request.method === 'POST' ? TWILIO_WEBHOOK_PATH.exec(request.path)?.[1] : undefined;
    if (market === undefined || !hosted.has(market)) {
      next();
      return;
    }
    formParser(request, response, next);
  });
  // JSON only, at most 64 KiB, objects and arrays only. No CORS middleware until origins exist.
  // inflate: false - a compressed body is refused with 415, never decompressed (Hassan L1).
  app.useBodyParser('json', { limit: '64kb', strict: true, inflate: false });
  app.use(answerBodyError);

  if (config.apiDocsEnabled) {
    SwaggerModule.setup('docs', app, buildOpenApiDocument(app));
  }
}

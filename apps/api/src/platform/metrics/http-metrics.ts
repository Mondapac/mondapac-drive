import type { IncomingMessage, ServerResponse } from 'node:http';
import type { MetricsRegistry } from './metrics-registry';

/** The route label of a request no route matched (a 404, or refused before routing). */
export const UNMATCHED_ROUTE = 'unmatched';

/** The request as Express leaves it once a route matched. */
interface RoutedRequest extends IncomingMessage {
  readonly baseUrl?: string;
  readonly route?: { readonly path?: unknown };
}

/**
 * The route template a request matched (`/fleet/admin/couriers/:id`), never its path: a path
 * holds ids and, on the tracking link, a credential. Read when the answer is finished, because
 * Express sets `route` only while it matches.
 */
export function routeTemplateOf(req: RoutedRequest): string {
  const path = req.route?.path;
  if (typeof path !== 'string') return UNMATCHED_ROUTE;
  return `${req.baseUrl ?? ''}${path}` || '/';
}

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/**
 * Express middleware counting every answered request and its duration, by method, route
 * template and status (handoff 58 item 1). Mounted first by `configureApp`, so a request the
 * body parser or a guard refuses is counted too.
 */
export function httpMetrics(registry: MetricsRegistry) {
  const requests = registry.counter(
    'drive_http_requests_total',
    'HTTP requests answered, by method, route template and status code',
    ['method', 'route', 'status'],
  );
  const duration = registry.histogram(
    'drive_http_request_duration_seconds',
    'Time from receiving a request to finishing its answer, by method and route template',
    ['method', 'route'],
  );
  return function countRequest(req: IncomingMessage, res: ServerResponse, next: () => void): void {
    const started = process.hrtime.bigint();
    res.once('finish', () => {
      const method = req.method !== undefined && METHODS.has(req.method) ? req.method : 'OTHER';
      const route = routeTemplateOf(req);
      requests.inc({ method, route, status: String(res.statusCode) });
      duration.observe({ method, route }, Number(process.hrtime.bigint() - started) / 1e9);
    });
    next();
  };
}
